import { ROOM_ALPHABET } from "./types";

export function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function parseFilename(name: string): { title: string; artist: string } {
  const base = name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim();
  const stripped = base.replace(/^\s*\d{1,3}\s*[-.)]+\s*/, "");
  const parts = stripped.split(/\s[-–—]\s/);
  if (parts.length >= 2) {
    return { artist: parts[0]!.trim(), title: parts.slice(1).join(" - ").trim() };
  }
  return { title: stripped || "未命名", artist: "未知艺人" };
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const s = Math.floor(seconds);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r.toString().padStart(2, "0")}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function makeRoomCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ROOM_ALPHABET[b % ROOM_ALPHABET.length];
  return out;
}

export function normalizeRoomCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 12);
}

/** Accept a bare code or a full invite URL (iPhone paste from Messages). */
export function parseRoomInput(raw: string): string {
  const trimmed = raw.trim();
  const fromPath = trimmed.match(/\/r\/([A-Za-z0-9_-]{4,16})/i);
  if (fromPath?.[1]) return normalizeRoomCode(fromPath[1]);
  try {
    const url = new URL(trimmed);
    const path = url.pathname.match(/\/r\/([A-Za-z0-9_-]{4,16})/i);
    if (path?.[1]) return normalizeRoomCode(path[1]);
  } catch {
    /* not a URL */
  }
  return normalizeRoomCode(trimmed);
}

export function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunk = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

const NAME_KEY = "tongpin-name";

export function loadSavedName(): string {
  if (typeof window === "undefined") return "听者";
  const stored = window.localStorage.getItem(NAME_KEY)?.trim();
  return stored && stored.length > 0 ? stored.slice(0, 24) : "听者";
}

export function saveName(name: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(NAME_KEY, name.slice(0, 24));
}

/** Quiet label palettes — low chroma, not a rainbow. */
export const LABEL_PALETTES = [
  { disc: "#161618", label: "#2a2c32", ink: "#c8ccd4" },
  { disc: "#141312", label: "#2c2824", ink: "#d7d0c8" },
  { disc: "#121416", label: "#24282c", ink: "#b7c3cc" },
  { disc: "#161414", label: "#2c2426", ink: "#d2c6c9" },
  { disc: "#121614", label: "#242c28", ink: "#c5d0c8" },
  { disc: "#141416", label: "#26262c", ink: "#c9c8d4" },
] as const;

export function paletteFor(seed: number) {
  return LABEL_PALETTES[seed % LABEL_PALETTES.length]!;
}
