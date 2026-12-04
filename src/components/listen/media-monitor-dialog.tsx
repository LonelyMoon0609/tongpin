import { AudioLines, Mic, Monitor, PanelsTopLeft } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  canMonitorMedia,
  mediaInputLevel,
  muteIncomingMedia,
  shareMediaWithRoom,
  startMediaMonitor,
  stopMediaMonitor,
  stopSharingMedia,
  unlockIncomingMedia,
  useMediaMonitor,
  type MediaScope,
} from "@/lib/listen/media-monitor";
import { micEnabled, onMicChange, startMic, stopMic } from "@/lib/listen/mic";
import { useListenStore } from "@/lib/listen/store";
import { cn } from "@/lib/utils";

const sources = [
  { value: "application", label: "应用或标签页", icon: PanelsTopLeft },
  { value: "system", label: "全局系统声音", icon: Monitor },
] as const;

function MediaInputMeter() {
  const [level, setLevel] = useState(0);

  useEffect(() => {
    const sample = () => setLevel(mediaInputLevel());
    sample();
    const timer = window.setInterval(sample, 120);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-foreground">输入电平</span>
        <span className="text-muted-foreground">
          {level > 0 ? "已收到声音" : "等待声音，请在已选来源中播放"}
        </span>
      </div>
      <div
        role="meter"
        aria-label="本机媒体输入电平"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={level}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full origin-left rounded-full bg-accent motion-safe:transition-transform"
          style={{ transform: `scaleX(${level / 100})` }}
        />
      </div>
    </div>
  );
}

export function MediaMonitorDialog() {
  const { scope, sharedTrack, incomingCount, incomingMuted, incomingBlocked } = useMediaMonitor();
  const connected = useListenStore((s) => s.meshConnected > 0);
  const micOn = useSyncExternalStore(onMicChange, micEnabled, () => false);
  const [source, setSource] = useState<MediaScope>("application");
  const [choosing, setChoosing] = useState(false);
  const [micBusy, setMicBusy] = useState(false);
  const [error, setError] = useState("");
  const available = canMonitorMedia();

  const choose = async () => {
    setError("");
    setChoosing(true);
    try {
      await startMediaMonitor(source);
    } catch (err) {
      setError(
        err instanceof DOMException
          ? "没有开启音频捕获。请在浏览器选择器中确认来源，并勾选音频。"
          : err instanceof Error
            ? err.message
            : "无法开启音频监听，请重新选择来源。",
      );
    } finally {
      setChoosing(false);
    }
  };

  const toggleMic = async () => {
    if (micOn) {
      stopMic();
      return;
    }
    setMicBusy(true);
    try {
      await startMic();
    } catch {
      toast("无法打开麦克风，请检查浏览器权限。");
    } finally {
      setMicBusy(false);
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn("relative", (scope || micOn || incomingCount > 0) && "text-accent")}
          aria-label="本机媒体监听"
          title={sharedTrack ? "正在共享本机音频" : "本机媒体监听"}
          onClick={() => {
            if (incomingBlocked) unlockIncomingMedia();
          }}
        >
          <AudioLines />
          {(sharedTrack || incomingCount > 0) && (
            <span
              aria-hidden="true"
              className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-accent"
            />
          )}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>本机媒体监听</DialogTitle>
          <DialogDescription>
            让同频的动效跟随本机声音，也可以把声音分享给一起听的人。
          </DialogDescription>
        </DialogHeader>
        <div className="mt-5 space-y-4">
          {available ? (
            <>
              <fieldset disabled={choosing} className="grid grid-cols-2 gap-2">
                <legend className="mb-2 text-sm font-medium">监听来源</legend>
                {sources.map(({ value, label, icon: Icon }) => (
                  <label key={value} className="cursor-pointer">
                    <input
                      type="radio"
                      name="media-source"
                      value={value}
                      checked={source === value}
                      onChange={() => {
                        setSource(value);
                        setError("");
                      }}
                      className="peer sr-only"
                    />
                    <span className="flex min-h-12 flex-col items-center justify-center gap-1.5 rounded-lg border border-border px-2 py-3 text-center text-sm text-muted-foreground peer-checked:border-accent/60 peer-checked:bg-accent/10 peer-checked:text-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
                      <Icon aria-hidden="true" className="size-4" />
                      {label}
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {source === "system"
                  ? "选中一个屏幕缩略图，打开底部的系统音频开关，再点「分享」。"
                  : "选中正在播放的窗口或标签页缩略图，打开底部的音频开关，再点「分享」。"}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" disabled={choosing} onClick={() => void choose()}>
                  {choosing ? "等待浏览器选择…" : scope ? "更换来源" : "开始监听"}
                </Button>
                {scope && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={choosing}
                    onClick={() => {
                      stopMediaMonitor();
                      setError("");
                    }}
                  >
                    停止监听
                  </Button>
                )}
              </div>
            </>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">
              此浏览器无法捕获本机媒体声音。可以用桌面版 Chrome 或 Edge 开启监听。
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {scope && (
            <div className="space-y-2 border-t border-border pt-4">
              <MediaInputMeter />
              <label className="flex min-h-11 items-center justify-between gap-3 text-sm font-medium">
                共享声音给房间
                <input
                  type="checkbox"
                  checked={!!sharedTrack}
                  disabled={!connected && !sharedTrack}
                  onChange={(event) =>
                    event.target.checked ? shareMediaWithRoom() : stopSharingMedia()
                  }
                  className="size-4 accent-primary"
                />
              </label>
              <p role="status" className="text-xs leading-relaxed text-muted-foreground">
                {scope === "system" ? "全局系统声音" : "应用或标签页"}
                {sharedTrack
                  ? " · 正在共享声音"
                  : connected
                    ? " · 仅本机监听。开启共享会暂停房间歌曲。"
                    : " · 仅本机监听。连接对方后可共享。"}
              </p>
            </div>
          )}
          {incomingCount > 0 && (
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <p role="status" className="text-sm">
                {sharedTrack ? "共享期间，已静音对方的媒体声音" : "对方正在共享媒体声音"}
              </p>
              {!sharedTrack && (
                <Button
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    if (incomingBlocked) unlockIncomingMedia();
                    else muteIncomingMedia(!incomingMuted);
                  }}
                >
                  {incomingBlocked ? "播放声音" : incomingMuted ? "取消静音" : "静音"}
                </Button>
              )}
            </div>
          )}
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 w-full justify-start border-t border-border px-0 text-muted-foreground"
            aria-pressed={micOn}
            disabled={micBusy}
            onClick={() => void toggleMic()}
          >
            <Mic aria-hidden="true" />
            {micOn ? "关闭麦克风律动" : "打开麦克风律动（仅本机动效）"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
