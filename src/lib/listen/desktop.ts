import { isAudioFile } from "./types";
import { pickerTypes } from "./caps";

export const MAX_IMPORT = 400;

export type DesktopOS = "windows" | "linux" | "mac" | "other";

export type DesktopEnv = {
  os: DesktopOS;
  isFirefox: boolean;
  isChromium: boolean;
  isStandalone: boolean;
  canFilePicker: boolean;
  canFolderPicker: boolean;
};

type PickerWindow = Window & {
  showOpenFilePicker?: (opts?: {
    multiple?: boolean;
    types?: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<Array<{ getFile: () => Promise<File> }>>;
  showDirectoryPicker?: (opts?: { id?: string; mode?: "read" }) => Promise<FileSystemDirectoryHandle>;
};

export function detectDesktop(): DesktopEnv {
  if (typeof navigator === "undefined" || typeof window === "undefined") {
    return {
      os: "other",
      isFirefox: false,
      isChromium: false,
      isStandalone: false,
      canFilePicker: false,
      canFolderPicker: false,
    };
  }
  const ua = navigator.userAgent;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    "";
  const isWin = /Win/i.test(platform) || /Windows/i.test(ua);
  const isMac = /Mac/i.test(platform) && !isWin;
  const isLinux = /Linux/i.test(platform) || /Linux|Fedora|Silverblue|X11/i.test(ua);
  const isFirefox = /Firefox\//.test(ua) && !/Seamonkey/i.test(ua);
  const isChromium = /Chrome|Chromium|Edg|OPR\//.test(ua) && !isFirefox;
  const w = window as PickerWindow;
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: window-controls-overlay)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches;
  return {
    os: isWin ? "windows" : isMac ? "mac" : isLinux ? "linux" : "other",
    isFirefox,
    isChromium,
    isStandalone: standalone,
    canFilePicker: typeof w.showOpenFilePicker === "function",
    canFolderPicker: typeof w.showDirectoryPicker === "function",
  };
}

export async function pickAudioFiles(allow: string[] | null = null): Promise<File[] | "abort" | "fallback"> {
  const w = window as PickerWindow;
  if (typeof w.showOpenFilePicker !== "function") return "fallback";
  try {
    const handles = await w.showOpenFilePicker({
      multiple: true,
      types: pickerTypes(allow),
    });
    const files = await Promise.all(handles.map((h) => h.getFile()));
    return files.filter(isAudioFile);
  } catch (err) {
    if ((err as DOMException).name === "AbortError") return "abort";
    return "fallback";
  }
}

export async function pickAudioFolder(): Promise<File[] | "abort" | "fallback"> {
  const w = window as PickerWindow;
  if (typeof w.showDirectoryPicker !== "function") return "fallback";
  try {
    const dir = await w.showDirectoryPicker({ id: "tongpin-music", mode: "read" });
    const files: File[] = [];
    await collectFromDir(dir, files, 0);
    return files;
  } catch (err) {
    if ((err as DOMException).name === "AbortError") return "abort";
    return "fallback";
  }
}

type DirHandle = FileSystemDirectoryHandle & {
  entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
};

async function collectFromDir(handle: FileSystemDirectoryHandle, out: File[], depth: number) {
  if (out.length >= MAX_IMPORT || depth > 8) return;
  for await (const [, entry] of (handle as DirHandle).entries()) {
    if (out.length >= MAX_IMPORT) return;
    if (entry.kind === "file") {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (isAudioFile(file)) out.push(file);
    } else if (entry.kind === "directory") {
      await collectFromDir(entry as FileSystemDirectoryHandle, out, depth + 1);
    }
  }
}

export async function filesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items ?? []);
  const entries = items.map((item) =>
    typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null,
  );
  const hasDir = entries.some((entry) => entry?.isDirectory);
  if (!hasDir) return Array.from(dt.files ?? []).filter(isAudioFile);

  const files: File[] = [];
  for (const entry of entries) {
    await walkEntry(entry, files);
    if (files.length >= MAX_IMPORT) break;
  }
  return files;
}

function walkEntry(entry: FileSystemEntry | null, out: File[]): Promise<void> {
  if (!entry || out.length >= MAX_IMPORT) return Promise.resolve();
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file(
        (file) => {
          if (isAudioFile(file) && out.length < MAX_IMPORT) out.push(file);
          resolve();
        },
        () => resolve(),
      );
    });
  }
  if (!entry.isDirectory) return Promise.resolve();
  return readAllEntries((entry as FileSystemDirectoryEntry).createReader()).then(async (children) => {
    for (const child of children) {
      if (out.length >= MAX_IMPORT) return;
      await walkEntry(child, out);
    }
  });
}

function readAllEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve) => {
    const all: FileSystemEntry[] = [];
    const pump = () => {
      reader.readEntries(
        (batch) => {
          if (!batch.length) {
            resolve(all);
            return;
          }
          all.push(...batch);
          pump();
        },
        () => resolve(all),
      );
    };
    pump();
  });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const el = document.createElement("textarea");
      el.value = text;
      el.setAttribute("readonly", "");
      el.style.cssText = "position:fixed;left:-9999px;top:0";
      document.body.appendChild(el);
      el.select();
      const ok = document.execCommand("copy");
      el.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

export async function shareLink(title: string, url: string): Promise<"shared" | "copied" | "aborted" | "failed"> {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url, text: title });
      return "shared";
    } catch (err) {
      if ((err as DOMException).name === "AbortError") return "aborted";
    }
  }
  return (await copyText(url)) ? "copied" : "failed";
}

export function applyStandaloneClass() {
  if (typeof document === "undefined") return () => {};
  const mq = window.matchMedia(
    "(display-mode: standalone), (display-mode: window-controls-overlay), (display-mode: minimal-ui)",
  );
  const apply = () => document.documentElement.classList.toggle("is-standalone", mq.matches);
  apply();
  mq.addEventListener("change", apply);
  return () => mq.removeEventListener("change", apply);
}
