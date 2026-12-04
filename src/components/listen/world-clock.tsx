import { useEffect, useMemo, useState } from "react";
import { Globe } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import {
  DEFAULT_TIMEZONE,
  TIMEZONES,
  formatClock,
  getSyncState,
  getSyncedNow,
  gmtOffsetLabel,
  loadTimezone,
  resolveTimezone,
  saveTimezone,
  subscribeSync,
  syncInternetTime,
} from "@/lib/listen/world-time";
import { cn } from "@/lib/utils";

export function WorldClock({ compact = false }: { compact?: boolean }) {
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [secondKey, setSecondKey] = useState(() => Math.floor(getSyncedNow() / 1000));
  const [sync, setSync] = useState(getSyncState);

  useEffect(() => {
    setTimezone(loadTimezone());
    setSecondKey(Math.floor(getSyncedNow() / 1000));
    const unsub = subscribeSync(() => {
      setSync(getSyncState());
      setSecondKey(Math.floor(getSyncedNow() / 1000));
    });
    void syncInternetTime();
    const tick = window.setInterval(() => {
      const nextSec = Math.floor(getSyncedNow() / 1000);
      setSecondKey((prev) => (prev === nextSec ? prev : nextSec));
    }, 250);
    const resync = window.setInterval(() => {
      void syncInternetTime();
    }, 5 * 60 * 1000);
    return () => {
      unsub();
      window.clearInterval(tick);
      window.clearInterval(resync);
    };
  }, []);

  const nowMs = secondKey * 1000;
  const clock = useMemo(() => formatClock(nowMs, timezone), [nowMs, timezone]);

  const minuteKey = Math.floor(secondKey / 60);
  const offsets = useMemo(() => {
    const map: Record<string, string> = {};
    for (const tz of TIMEZONES) {
      map[tz.id] = gmtOffsetLabel(resolveTimezone(tz.id), minuteKey * 60_000);
    }
    return map;
  }, [minuteKey]);

  const selected = TIMEZONES.find((tz) => tz.id === timezone) ?? TIMEZONES[0];
  const selectedOffset = offsets[timezone] ?? clock.offset;

  const onTimezone = (id: string) => {
    setTimezone(id);
    saveTimezone(id);
  };

  const syncLabel =
    sync === "ok"
      ? "已与网络同步"
      : sync === "syncing" || sync === "idle"
        ? "正在同步网络时间"
        : "本机时间";

  return (
    <section
      className={cn(
        "glass w-full max-w-sm rounded-[28px] px-5 text-center lg:grid lg:max-w-md lg:grid-cols-[auto_minmax(0,1fr)] lg:items-center lg:gap-5 lg:rounded-xl lg:px-4 lg:py-2",
        compact ? "mt-2 py-2.5" : "mt-2 py-3 sm:py-4",
      )}
      aria-label="世界时钟"
    >
      <div className="contents lg:block lg:text-left">
        <p
          suppressHydrationWarning
          className={cn(
            "font-mono tabular-nums tracking-widest text-foreground lg:text-2xl",
            compact ? "text-2xl" : "text-3xl",
          )}
        >
          {clock.hour}
          <span className="clock-colon mx-0.5 text-muted-foreground">:</span>
          {clock.minute}
          <span className="clock-colon mx-0.5 text-muted-foreground">:</span>
          {clock.second}
        </p>
        <p suppressHydrationWarning className="mt-1.5 text-xs tracking-wide text-muted-foreground lg:mt-0.5">
          {clock.offset} · {clock.dateLabel}
        </p>
      </div>
      <div className="contents lg:block lg:min-w-0">
        <div className="mt-3 text-left lg:mt-0">
          <Select value={timezone} onValueChange={onTimezone}>
            <SelectTrigger className="h-11 lg:h-8" aria-label="选择时区">
              <Globe className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">
                {selected?.city}
                <span className="ml-2 font-mono text-xs text-muted-foreground">{selectedOffset}</span>
              </span>
            </SelectTrigger>
            <SelectContent>
              {TIMEZONES.map((tz) => (
                <SelectItem key={tz.id} value={tz.id}>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate">{tz.city}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {offsets[tz.id] ?? ""}
                    </span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="mt-2 text-xs text-muted-foreground lg:mt-1">{syncLabel}</p>
      </div>
    </section>
  );
}
