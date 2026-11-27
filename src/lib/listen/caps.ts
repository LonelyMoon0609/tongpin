import { AUDIO_ACCEPT } from "./types";

export type ClientPlatform = "ios" | "android" | "desktop";

export type ClientCaps = {
  platform: ClientPlatform;
  exts: string[];
};

const DESKTOP_EXTS = [
  "mp3",
  "mp2",
  "wav",
  "wave",
  "bwf",
  "flac",
  "ogg",
  "oga",
  "opus",
  "spx",
  "m4a",
  "m4b",
  "aac",
  "webm",
  "weba",
  "wma",
  "asf",
  "aiff",
  "aif",
  "aifc",
  "caf",
  "ape",
  "wv",
  "mpc",
  "dsf",
  "dff",
  "mka",
];

// iOS 11+ natively supports FLAC, AIFF, CAF, AAC/ALAC (M4A/M4B), MP3, and WAV
const IOS_EXTS = ["mp3", "m4a", "m4b", "aac", "wav", "wave", "flac", "aiff", "aif", "caf"];

const ANDROID_CHROME_EXTS = [
  "mp3",
  "m4a",
  "m4b",
  "aac",
  "wav",
  "wave",
  "ogg",
  "oga",
  "opus",
  "webm",
  "weba",
  "flac",
];

const ANDROID_FIREFOX_EXTS = ["mp3", "wav", "wave", "ogg", "oga", "opus", "webm", "weba", "flac"];

const MIME_EXT: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/mp3": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/wav": "wav",
  "audio/wave": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac",
  "audio/x-flac": "flac",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/x-caf": "caf",
  "audio/x-ms-wma": "wma",
  "audio/aiff": "aiff",
  "audio/x-aiff": "aiff",
  "audio/ape": "ape",
  "audio/x-ape": "ape",
  "audio/x-wavpack": "wv",
  "audio/wavpack": "wv",
  "audio/musepack": "mpc",
  "audio/x-musepack": "mpc",
  "audio/x-dsf": "dsf",
  "audio/dsf": "dsf",
  "audio/x-dff": "dff",
  "audio/x-matroska": "mka",
};

const EXT_MIME: Record<string, string[]> = {
  mp3: ["audio/mpeg", "audio/mp3"],
  m4a: ['audio/mp4; codecs="mp4a.40.2"', "audio/mp4", "audio/x-m4a"],
  m4b: ['audio/mp4; codecs="mp4a.40.2"', "audio/mp4"],
  aac: ["audio/aac", "audio/mp4"],
  wav: ["audio/wav", "audio/x-wav"],
  wave: ["audio/wav", "audio/x-wav"],
  flac: ["audio/flac", "audio/x-flac"],
  ogg: ['audio/ogg; codecs="vorbis"', "audio/ogg"],
  oga: ['audio/ogg; codecs="vorbis"', "audio/ogg"],
  opus: ['audio/ogg; codecs="opus"', 'audio/webm; codecs="opus"'],
  webm: ['audio/webm; codecs="opus"', "audio/webm"],
  weba: ["audio/webm"],
  caf: ["audio/x-caf"],
  wma: ["audio/x-ms-wma"],
  asf: ["audio/x-ms-wma"],
  aiff: ["audio/aiff", "audio/x-aiff"],
  aif: ["audio/aiff", "audio/x-aiff"],
  aifc: ["audio/aiff", "audio/x-aiff"],
  ape: ["audio/ape", "audio/x-ape"],
  wv: ["audio/x-wavpack", "audio/wavpack"],
  mpc: ["audio/musepack", "audio/x-musepack"],
  dsf: ["audio/x-dsf", "audio/dsf"],
  dff: ["audio/x-dff"],
  mka: ["audio/x-matroska"],
  mp2: ["audio/mpeg"],
  spx: ['audio/ogg; codecs="speex"'],
};

function probePlayable(uaList: string[]): string[] {
  if (typeof Audio === "undefined") return uaList;
  const el = document.createElement("audio");
  const hit = uaList.filter((ext) => {
    const mimes = EXT_MIME[ext];
    if (!mimes) return false;
    return mimes.some((m) => el.canPlayType(m) !== "");
  });
  return hit.length ? hit : uaList;
}

export function capsFromHello(platform?: ClientPlatform, exts?: string[]): ClientCaps | null {
  if (!platform) return null;
  if (exts?.length) return { platform, exts };
  if (platform === "ios") return { platform, exts: IOS_EXTS };
  if (platform === "android") return { platform, exts: ANDROID_CHROME_EXTS };
  return { platform, exts: DESKTOP_EXTS };
}

export function detectCaps(): ClientCaps {
  if (typeof navigator === "undefined") return { platform: "desktop", exts: DESKTOP_EXTS };
  const ua = navigator.userAgent || "";
  const ios =
    /iP(hone|ad|od)/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(ua);
  if (ios) return { platform: "ios", exts: probePlayable(IOS_EXTS) };
  if (android) {
    const list = /Firefox\//.test(ua) ? ANDROID_FIREFOX_EXTS : ANDROID_CHROME_EXTS;
    return { platform: "android", exts: probePlayable(list) };
  }
  return { platform: "desktop", exts: DESKTOP_EXTS };
}

export function fileExt(name: string): string {
  const ext = name.split(".").pop()?.toLowerCase() || "";
  if (ext === "wave") return "wav";
  if (ext === "oga") return "ogg";
  if (ext === "weba") return "webm";
  if (ext === "aif" || ext === "aifc") return "aiff";
  return ext;
}

export function fileAllowed(file: { name: string }, allow: string[] | null): boolean {
  if (!allow) return true;
  const ext = fileExt(file.name);
  return allow.includes(ext) || allow.includes(file.name.split(".").pop()?.toLowerCase() || "");
}

export function trackAllowed(track: { mime: string; title: string }, allow: string[] | null): boolean {
  if (!allow) return true;
  const fromTitle = fileExt(track.title);
  if (fromTitle && allow.includes(fromTitle)) return true;
  const fromMime = MIME_EXT[track.mime] || "";
  return Boolean(fromMime && allow.includes(fromMime));
}

export function mobileAllowList(peerCaps: Record<string, ClientCaps>): string[] | null {
  const mobiles = Object.values(peerCaps).filter((c) => c.platform === "ios" || c.platform === "android");
  if (mobiles.length === 0) return null;
  let next = new Set(mobiles[0]!.exts);
  for (const m of mobiles.slice(1)) {
    const allowed = new Set(m.exts);
    next = new Set([...next].filter((ext) => allowed.has(ext)));
  }
  return [...next];
}

export function peerDeviceLabel(peerCaps: Record<string, ClientCaps>): string | null {
  const values = Object.values(peerCaps);
  if (values.some((c) => c.platform === "ios")) return "iPhone";
  if (values.some((c) => c.platform === "android")) return "Android";
  return null;
}

export function formatAllowText(exts: string[]): string {
  const order = ["flac", "mp3", "m4a", "aac", "wav", "aiff", "ogg", "opus", "webm"];
  const pretty = [...new Set(exts.map((e) => fileExt(e)))].filter((e) => order.includes(e));
  pretty.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return pretty.map((e) => e.toUpperCase()).join("、");
}

export function acceptAttr(allow: string[] | null): string {
  if (!allow) return AUDIO_ACCEPT;
  return [...new Set(allow.map((e) => `.${e}`))].join(",");
}

export function pickerTypes(allow: string[] | null): { description: string; accept: Record<string, string[]> }[] {
  if (!allow) {
    return [
      {
        description: "音频文件",
        accept: {
          "audio/*": [
            ".mp3",
            ".mp2",
            ".wav",
            ".flac",
            ".ogg",
            ".oga",
            ".opus",
            ".spx",
            ".m4a",
            ".m4b",
            ".aac",
            ".webm",
            ".wma",
            ".aiff",
            ".aif",
            ".ape",
            ".wv",
            ".mpc",
            ".dsf",
            ".dff",
            ".mka",
          ],
        },
      },
    ];
  }
  const accept: Record<string, string[]> = {};
  const mimeKey: Record<string, string> = {
    mp3: "audio/mpeg",
    m4a: "audio/mp4",
    aac: "audio/aac",
    wav: "audio/wav",
    wave: "audio/wav",
    flac: "audio/flac",
    ogg: "audio/ogg",
    oga: "audio/ogg",
    opus: "audio/ogg",
    webm: "audio/webm",
    wma: "audio/x-ms-wma",
    asf: "audio/x-ms-wma",
    aiff: "audio/aiff",
    aif: "audio/aiff",
    caf: "audio/x-caf",
    ape: "audio/ape",
    wv: "audio/x-wavpack",
    mpc: "audio/musepack",
    dsf: "audio/x-dsf",
    dff: "audio/x-dff",
    mka: "audio/x-matroska",
    mp2: "audio/mpeg",
    spx: "audio/ogg",
    m4b: "audio/mp4",
  };
  for (const ext of allow) {
    const key = mimeKey[ext];
    if (!key) continue;
    const list = accept[key] ?? (accept[key] = []);
    const dot = `.${ext}`;
    if (!list.includes(dot)) list.push(dot);
  }
  return [{ description: "对方可播放的格式", accept }];
}
