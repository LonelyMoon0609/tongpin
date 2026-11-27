export const DEFAULT_TIMEZONE = "Etc/UTC";
const TZ_KEY = "tongpin-timezone";

export type TimezoneOption = {
  id: string;
  city: string;
};

export const TIMEZONES: TimezoneOption[] = [
  { id: "Etc/UTC", city: "格林尼治" },
  { id: "system", city: "系统时区" },
  { id: "Pacific/Honolulu", city: "檀香山" },
  { id: "America/Los_Angeles", city: "洛杉矶" },
  { id: "America/Denver", city: "丹佛" },
  { id: "America/Chicago", city: "芝加哥" },
  { id: "America/New_York", city: "纽约" },
  { id: "America/Sao_Paulo", city: "圣保罗" },
  { id: "Europe/London", city: "伦敦" },
  { id: "Europe/Paris", city: "巴黎" },
  { id: "Europe/Berlin", city: "柏林" },
  { id: "Europe/Moscow", city: "莫斯科" },
  { id: "Africa/Cairo", city: "开罗" },
  { id: "Asia/Dubai", city: "迪拜" },
  { id: "Asia/Kolkata", city: "新德里" },
  { id: "Asia/Bangkok", city: "曼谷" },
  { id: "Asia/Shanghai", city: "北京" },
  { id: "Asia/Hong_Kong", city: "香港" },
  { id: "Asia/Singapore", city: "新加坡" },
  { id: "Asia/Tokyo", city: "东京" },
  { id: "Asia/Seoul", city: "首尔" },
  { id: "Australia/Sydney", city: "悉尼" },
  { id: "Pacific/Auckland", city: "奥克兰" },
];

export function isValidTimeZone(tz: string): boolean {
  if (tz === "system") return true;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz }).format(0);
    return true;
  } catch {
    return false;
  }
}

export function loadTimezone(): string {
  if (typeof window === "undefined") return DEFAULT_TIMEZONE;
  const stored = window.localStorage.getItem(TZ_KEY)?.trim();
  if (stored && isValidTimeZone(stored)) return stored;
  return DEFAULT_TIMEZONE;
}

export function saveTimezone(tz: string) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TZ_KEY, tz);
}

export function resolveTimezone(id: string): string {
  if (id === "system") {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIMEZONE;
  }
  return isValidTimeZone(id) ? id : DEFAULT_TIMEZONE;
}

export function gmtOffsetLabel(timeZone: string, at: number): string {
  if (timeZone === "Etc/UTC" || timeZone === "UTC" || timeZone === "GMT") return "GMT";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "shortOffset",
    }).formatToParts(new Date(at));
    const raw = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
    if (raw === "GMT" || raw === "UTC") return "GMT";
    return raw.replace("UTC", "GMT").replace("GMT+0", "GMT").replace("GMT-0", "GMT");
  } catch {
    return "GMT";
  }
}

export function formatClock(at: number, timeZone: string) {
  const tz = resolveTimezone(timeZone);
  const timeParts = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(at));

  const pick = (parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";

  return {
    hour: pick(timeParts, "hour").padStart(2, "0"),
    minute: pick(timeParts, "minute").padStart(2, "0"),
    second: pick(timeParts, "second").padStart(2, "0"),
    dateLabel: new Intl.DateTimeFormat("zh-CN", {
      timeZone: tz,
      weekday: "short",
      month: "long",
      day: "numeric",
    }).format(new Date(at)),
    offset: gmtOffsetLabel(tz, at),
    zone: tz,
  };
}

export type SyncState = "idle" | "syncing" | "ok" | "local";

let offsetMs = 0;
let syncState: SyncState = "idle";
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getSyncedNow() {
  return Date.now() + offsetMs;
}

export function getSyncState() {
  return syncState;
}

export function subscribeSync(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

async function unixFromJson(res: Response): Promise<number | null> {
  const data: unknown = await res.clone().json().catch(() => null);
  if (data && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    if (typeof rec.unix === "number" && Number.isFinite(rec.unix)) return rec.unix;
    if (typeof rec.unixtime === "number" && Number.isFinite(rec.unixtime)) {
      return rec.unixtime * 1000;
    }
    if (typeof rec.dateTime === "string") {
      const t = Date.parse(rec.dateTime);
      if (Number.isFinite(t)) return t;
    }
    if (typeof rec.utc_datetime === "string") {
      const t = Date.parse(rec.utc_datetime);
      if (Number.isFinite(t)) return t;
    }
  }
  const header = res.headers.get("date");
  if (header) {
    const t = Date.parse(header);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

const SOURCES: Array<() => Promise<number | null>> = [
  async () => {
    const res = await fetch("/api/time", { cache: "no-store" });
    if (!res.ok) return null;
    return unixFromJson(res);
  },
  async () => {
    const res = await fetch("https://worldtimeapi.org/api/timezone/Etc/UTC", {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return unixFromJson(res);
  },
  async () => {
    const res = await fetch("https://timeapi.io/api/Time/current/zone?timeZone=UTC", {
      cache: "no-store",
    });
    if (!res.ok) return null;
    return unixFromJson(res);
  },
];

export async function syncInternetTime(): Promise<boolean> {
  syncState = "syncing";
  emit();
  for (const source of SOURCES) {
    try {
      const t0 = Date.now();
      const unix = await source();
      const t1 = Date.now();
      if (typeof unix === "number" && Number.isFinite(unix)) {
        offsetMs = unix + (t1 - t0) / 2 - t1;
        syncState = "ok";
        emit();
        return true;
      }
    } catch {
      // try the next source
    }
  }
  syncState = "local";
  emit();
  return false;
}
