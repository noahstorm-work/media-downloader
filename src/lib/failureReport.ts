import { diagnose } from "./doctor";
import { classifyFailure, type FailureKind } from "./failures";
import type { DownloadItem } from "./types";

const GROUPS: Array<{
  kind: FailureKind;
  heading: string;
  summary: string;
}> = [
  { kind: "retryable", heading: "Recoverable", summary: "recoverable" },
  {
    kind: "needs_action",
    heading: "Needs cookies or settings",
    summary: "needs action",
  },
  {
    kind: "permanent",
    heading: "Unavailable or removed",
    summary: "unavailable or removed",
  },
];

const FOOTER =
  "_Review before sharing: titles, links and error messages can contain personal data._";

function errorLine(item: DownloadItem): string {
  const direct = (item.error ?? "").trim();
  if (direct) return direct.replace(/\s+/g, " ");
  const lines = (item.rawLog ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] ?? "No error message").replace(/\s+/g, " ");
}

/** Build a compact, grouped failure summary for bug reports and support. */
export function buildFailureReport(items: DownloadItem[]): string {
  const failed = items.filter((item) => item.status === "failed");
  const grouped = new Map<FailureKind, DownloadItem[]>();
  for (const group of GROUPS) grouped.set(group.kind, []);
  for (const item of failed) {
    const kind = classifyFailure(item.error, item.rawLog);
    grouped.get(kind)?.push(item);
  }
  for (const list of grouped.values()) {
    list.sort(
      (a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0),
    );
  }

  const counts = GROUPS.map(
    (group) => `${group.summary}: ${grouped.get(group.kind)?.length ?? 0}`,
  ).join(", ");
  const lines = [
    "# Media Downloader failed downloads",
    "",
    `- Total: ${failed.length} (${counts})`,
  ];

  for (const group of GROUPS) {
    const list = grouped.get(group.kind) ?? [];
    if (list.length === 0) continue;
    lines.push("", `## ${group.heading} (${list.length})`, "");
    list.forEach((item, index) => {
      const diagnosis = diagnose(`${item.error ?? ""}\n${item.rawLog ?? ""}`);
      if (index > 0) lines.push("");
      lines.push(
        `${index + 1}. ${item.title?.trim() || "Untitled"}`,
        `   - URL: ${item.url}`,
        `   - Diagnosis: ${diagnosis?.code ?? "unrecognized"}`,
        `   - Error: ${errorLine(item)}`,
      );
    });
  }

  lines.push("", FOOTER);
  return `${lines.join("\n")}\n`;
}
