import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  check: vi.fn(),
  download: vi.fn(),
  install: vi.fn(),
  close: vi.fn(),
  relaunch: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({ check: mocks.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: mocks.relaunch }));

/** Shape the updater plugin hands back; only the fields the store reads. */
function release(overrides: Record<string, unknown> = {}) {
  return {
    version: "0.3.1",
    currentVersion: "0.3.0",
    body: "Fixes and polish.",
    date: "2026-12-01T00:00:00Z",
    download: mocks.download,
    install: mocks.install,
    close: mocks.close,
    ...overrides,
  };
}

async function loadStore() {
  vi.resetModules();
  const { useUpdateStore } = await import("./updateStore");
  return useUpdateStore;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.check.mockResolvedValue(null);
  mocks.download.mockResolvedValue(undefined);
  mocks.install.mockResolvedValue(undefined);
  mocks.close.mockResolvedValue(undefined);
  mocks.relaunch.mockResolvedValue(undefined);
});

describe("updateStore", () => {
  it("surfaces an available release", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());

    await store.getState().check();

    expect(mocks.check).toHaveBeenCalledWith({ timeout: 15_000 });
    expect(store.getState().status).toBe("available");
    expect(store.getState().release).toEqual({
      version: "0.3.1",
      currentVersion: "0.3.0",
      notes: "Fixes and polish.",
      date: "2026-12-01T00:00:00Z",
    });
  });

  it("reports when the running version is current", async () => {
    const store = await loadStore();

    await store.getState().check();

    expect(store.getState().status).toBe("current");
    expect(store.getState().release).toBeNull();
  });

  it("keeps a failed launch check quiet but reports a manual one", async () => {
    const store = await loadStore();
    mocks.check.mockRejectedValue("network unreachable");

    await store.getState().check({ silent: true });
    expect(store.getState().status).toBe("idle");
    expect(store.getState().error).toBe("network unreachable");

    await store.getState().check();
    expect(store.getState().status).toBe("error");
  });

  it("tracks download progress and finishes in the ready state", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();

    const seen: Array<number | null> = [];
    mocks.download.mockImplementation(
      async (onEvent: (event: unknown) => void) => {
        onEvent({ event: "Started", data: { contentLength: 1000 } });
        onEvent({ event: "Progress", data: { chunkLength: 250 } });
        seen.push(store.getState().progress);
        onEvent({ event: "Progress", data: { chunkLength: 750 } });
        seen.push(store.getState().progress);
      },
    );

    await store.getState().download();

    expect(seen).toEqual([25, 100]);
    expect(store.getState().status).toBe("ready");
    expect(store.getState().downloadedBytes).toBe(1000);
    expect(store.getState().totalBytes).toBe(1000);
  });

  it("downloads without a known size", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    mocks.download.mockImplementation(
      async (onEvent: (event: unknown) => void) => {
        onEvent({ event: "Progress", data: { chunkLength: 512 } });
        expect(store.getState().progress).toBeNull();
      },
    );

    await store.getState().download();

    expect(store.getState().status).toBe("ready");
    expect(store.getState().progress).toBe(100);
  });

  it("reports a failed download instead of pretending it installed", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    mocks.download.mockRejectedValue(new Error("disk full"));

    await store.getState().download();

    expect(store.getState().status).toBe("error");
    expect(store.getState().error).toBe("disk full");
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it("installs the downloaded release and restarts", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    await store.getState().download();

    await store.getState().install();

    expect(mocks.install).toHaveBeenCalledTimes(1);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it("never discards a downloaded update with a background check", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    await store.getState().download();
    mocks.check.mockClear();

    await store.getState().check({ silent: true });

    expect(mocks.check).not.toHaveBeenCalled();
    expect(store.getState().status).toBe("ready");
  });

  it("retries a failed download without checking again", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    mocks.download.mockRejectedValueOnce(new Error("disk full"));
    await store.getState().download();
    expect(store.getState().errorStage).toBe("download");

    mocks.check.mockClear();
    mocks.download.mockReset();
    mocks.download.mockResolvedValue(undefined);
    await store.getState().retry();

    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.download).toHaveBeenCalledTimes(1);
    expect(store.getState().status).toBe("ready");
    expect(store.getState().errorStage).toBeNull();
  });

  it("retries a failed install without downloading again", async () => {
    const store = await loadStore();
    mocks.check.mockResolvedValue(release());
    await store.getState().check();
    await store.getState().download();
    mocks.install.mockRejectedValueOnce(new Error("permission denied"));
    mocks.relaunch.mockClear();
    await store.getState().install();
    expect(store.getState().errorStage).toBe("install");

    mocks.download.mockClear();
    await store.getState().retry();

    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.install).toHaveBeenCalledTimes(2);
    expect(mocks.relaunch).toHaveBeenCalledTimes(1);
  });

  it("retries a failed check with another check", async () => {
    const store = await loadStore();
    mocks.check.mockRejectedValueOnce("network unreachable");
    await store.getState().check();
    expect(store.getState().errorStage).toBe("check");

    mocks.check.mockResolvedValueOnce(null);
    await store.getState().retry();

    expect(mocks.check).toHaveBeenCalledTimes(2);
    expect(store.getState().status).toBe("current");
  });

  it("ignores a download with no release to download", async () => {
    const store = await loadStore();

    await store.getState().download();

    expect(mocks.download).not.toHaveBeenCalled();
    expect(store.getState().status).toBe("idle");
  });
});
