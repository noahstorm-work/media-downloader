export {};

declare global {
  interface Window {
    __downloads: Array<{
      id: string;
      url: string;
      title?: string;
      status: string;
      outputPath?: string;
      uploader?: string;
      updatedAt?: string;
      queuePriority?: number;
      playlistIndex?: number;
      progress?: number;
      format?: { kind?: string };
      error?: string;
      rawLog?: string;
    }>;
    __emit: (payload: unknown) => void;
    /** Set before the app loads to make the updater report a release. */
    __mockUpdate?: {
      rid: number;
      currentVersion: string;
      version: string;
      body: string;
      date: string;
    } | null;
    __updateInstalled?: boolean;
    __missingDownloads?: string[];
    __mockPrioritizeError?: boolean;
    __mockReorderError?: boolean;
    __reorderRequests?: string[][];
    __queueRequests?: Array<{
      url?: string;
      title?: string;
      format?: { kind?: string };
    }>;
    __queuePlaylistRequests?: Array<{
      playlistId?: string;
      playlistTitle?: string;
      items?: Array<{
        url?: string;
        title?: string;
        index?: number;
      }>;
    }>;
    __syncPreviewRequests?: Array<{
      playlistId?: string;
      sourceUrl?: string | null;
    }>;
    __syncApplyTokens?: string[];
    __mockSyncConfig?: {
      requiresSourceUrl?: boolean;
      suggestedUrl?: string | null;
      preview?: unknown;
      previewError?: string;
      previewDelayMs?: number;
      apply?: unknown;
      applyError?: string;
    };
    __lastMessage?: {
      message?: string;
      title?: string;
      kind?: string;
      buttons?: unknown;
    };
    __mockMessageResponse?: string;
    __notifications?: Array<{ title: string; body?: string }>;
    __copied?: string;
    __clipboardText?: string;
    __lastSavedSettings?: {
      notifyOnComplete?: boolean;
      notifyOnFailed?: boolean;
      resumeOnLaunch?: boolean;
    };
    __TAURI_INTERNALS__: {
      invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
      transformCallback: (callback: (event: unknown) => void) => number;
      unregisterCallback: (id: number) => void;
      convertFileSrc: (path: string) => string;
    };
    __TAURI_EVENT_PLUGIN_INTERNALS__: {
      unregisterListener: (event: string, id: number) => void;
    };
  }
}
