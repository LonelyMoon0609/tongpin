import { useNavigate } from "@tanstack/react-router";
import {
  AudioLines,
  Check,
  Copy,
  FolderOpen,
  ImagePlus,
  Link2,
  LogOut,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Upload,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Drawer } from "vaul";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { LensFilter } from "./lens-filter";
import { ParticleRing } from "./particle-ring";
import { CamelotWheel } from "./camelot-wheel";
import { Waveform } from "./waveform";
import { WorldClock } from "./world-clock";
import {
  acceptAttr,
  fileAllowed,
  formatAllowText,
  mobileAllowList,
  peerDeviceLabel,
} from "@/lib/listen/caps";
import {
  applyStandaloneClass,
  copyText,
  detectDesktop,
  filesFromDataTransfer,
  pickAudioFiles,
  pickAudioFolder,
  shareLink,
} from "@/lib/listen/desktop";
import { bindMediaKeys, engine } from "@/lib/listen/engine";
import {
  formatAnalysis,
  formatCamelotHint,
  getAnalysis,
  requestAnalysis,
  subscribeAnalysis,
  type TrackAnalysis,
} from "@/lib/listen/analysis";
import { applySceneBackground } from "@/lib/listen/lens";
import { formatBytes, formatTime, loadSavedName, makeRoomCode, parseRoomInput } from "@/lib/listen/media";
import { micEnabled, onMicChange, startMic, stopMic } from "@/lib/listen/mic";
import { RoomMesh, removeTrackEverywhere, sendChat } from "@/lib/listen/session";
import { useListenStore } from "@/lib/listen/store";
import { formatAudioFormat, getCoverUrl, hydrateTags } from "@/lib/listen/tags";
import { requestWaveform } from "@/lib/listen/waveform";
import type { RepeatMode, Track } from "@/lib/listen/types";
import { encodeWallpaper, hydrateWallpaper, loadWallpaper, saveWallpaper } from "@/lib/listen/wallpaper";
import { getSyncedNow } from "@/lib/listen/world-time";
import { cn } from "@/lib/utils";

export function ListenApp({ initialRoom }: { initialRoom?: string }) {
  const navigate = useNavigate();
  const name = useListenStore((s) => s.name);
  const roomCode = useListenStore((s) => s.roomCode);
  const peerCaps = useListenStore((s) => s.peerCaps);
  const fileAccept = acceptAttr(mobileAllowList(peerCaps));
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [ready, setReady] = useState(false);

  useState(() => {
    if (initialRoom) {
      const code = parseRoomInput(initialRoom);
      if (code) useListenStore.getState().setRoomCode(code);
    }
    return null;
  });

  const tracks = useListenStore((s) => s.tracks);
  const activeTrackId = useListenStore((s) => s.playback.trackId);

  useEffect(() => {
    const saved = loadSavedName();
    if (saved) useListenStore.getState().setName(saved);
    setReady(true);
    const stop = engine.attach();
    const unbind = bindMediaKeys();
    const unStandalone = applyStandaloneClass();
    return () => {
      unbind();
      stop();
      unStandalone();
    };
  }, []);

  useEffect(() => {
    for (const track of tracks) {
      if (track.ready >= 1) {
        void hydrateTags(track.id);
      }
    }
    if (!activeTrackId) return;
    const activeIdx = tracks.findIndex((t) => t.id === activeTrackId);
    const activeTrack = activeIdx >= 0 ? tracks[activeIdx] : undefined;
    if (activeTrack && activeTrack.ready >= 1) {
      requestWaveform(activeTrack.id);
      requestAnalysis(activeTrack.id);
    }
    const nextTrack = activeIdx >= 0 ? tracks[(activeIdx + 1) % tracks.length] : undefined;
    if (nextTrack && nextTrack.id !== activeTrackId && nextTrack.ready >= 1) {
      requestWaveform(nextTrack.id);
    }
  }, [tracks, activeTrackId]);

  const ingest = (list: FileList | File[] | null) => {
    if (!list) return;
    let files = Array.from(list);
    if (files.length > 400) {
      files = files.slice(0, 400);
      toast("一次最多加入 400 首");
    }
    const allow = mobileAllowList(useListenStore.getState().peerCaps);
    const skipped = allow ? files.filter((f) => !fileAllowed(f, allow)) : [];
    const playable = allow ? files.filter((f) => fileAllowed(f, allow)) : files;
    const added = useListenStore.getState().addLocalFiles(playable);
    const device = peerDeviceLabel(useListenStore.getState().peerCaps);
    if (skipped.length && allow && device) {
      toast(`对方是 ${device}，已跳过 ${skipped.length} 首。请用 ${formatAllowText(allow)}`);
    } else if (added.length === 0) {
      toast(allow && device ? `对方是 ${device}，请选择 ${formatAllowText(allow)}` : "请选择音频文件");
    }
  };

  const openFiles = async () => {
    const picked = await pickAudioFiles(mobileAllowList(useListenStore.getState().peerCaps));
    if (picked === "abort") return;
    if (picked === "fallback") {
      fileRef.current?.click();
      return;
    }
    ingest(picked);
  };

  const openFolder = async () => {
    const picked = await pickAudioFolder();
    if (picked === "abort") return;
    if (picked === "fallback") {
      folderRef.current?.click();
      return;
    }
    ingest(picked);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return;
      const s = useListenStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.code === "KeyO") {
        e.preventDefault();
        if (e.shiftKey) void openFolder();
        else void openFiles();
        return;
      }
      if (e.code === "Space") {
        e.preventDefault();
        s.toggle();
      } else if (e.code === "ArrowRight") s.seek(s.playback.position + 5);
      else if (e.code === "ArrowLeft") s.seek(Math.max(0, s.playback.position - 5));
      else if (e.code === "ArrowUp") {
        e.preventDefault();
        s.setVolume(s.volume + 0.05);
      } else if (e.code === "ArrowDown") {
        e.preventDefault();
        s.setVolume(s.volume - 0.05);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const createRoom = () => {
    const code = makeRoomCode();
    useListenStore.getState().setCreatedHere(true);
    useListenStore.getState().setRoomCode(code);
    void navigate({ to: "/r/$code", params: { code } });
  };

  const joinRoom = (raw: string) => {
    const code = parseRoomInput(raw);
    if (code.length < 4) {
      toast("房间号太短");
      return;
    }
    useListenStore.getState().setCreatedHere(false);
    useListenStore.getState().setRoomCode(code);
    void navigate({ to: "/r/$code", params: { code } });
  };

  const leaveRoom = () => {
    useListenStore.getState().leaveRoom();
    void navigate({ to: "/" });
  };

  return (
    <>
      {ready && roomCode ? <RoomMesh key={roomCode} code={roomCode} name={name} /> : null}
      <input
        ref={fileRef}
        type="file"
        accept={fileAccept}
        multiple
        className="sr-only"
        onChange={(e) => {
          ingest(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        className="sr-only"
        {...{ webkitdirectory: "", directory: "" }}
        onChange={(e) => {
          ingest(e.target.files);
          e.currentTarget.value = "";
        }}
      />
      <DropLayer onFiles={ingest} />
      <LensFilter />
      <WallpaperLayer />
      <Shell
        openFiles={openFiles}
        openFolder={openFolder}
        createRoom={createRoom}
        joinRoom={joinRoom}
        leaveRoom={leaveRoom}
      />
      <GestureGate />
    </>
  );
}

function DropLayer({ onFiles }: { onFiles: (files: FileList | File[]) => void }) {
  const dragging = useListenStore((s) => s.dragging);
  const setDragging = useListenStore((s) => s.setDragging);
  const peerCaps = useListenStore((s) => s.peerCaps);
  const onFilesRef = useRef(onFiles);
  onFilesRef.current = onFiles;

  useEffect(() => {
    const isFileDrag = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const onOver = (e: DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const dt = e.dataTransfer;
      if (!dt) return;
      void filesFromDataTransfer(dt).then((files) => {
        if (files.length) onFilesRef.current(files);
        else toast("请选择音频文件");
      });
    };
    const onEnd = () => setDragging(false);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragend", onEnd);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragend", onEnd);
    };
  }, [setDragging]);

  if (!dragging) return null;
  const allow = mobileAllowList(peerCaps);
  const device = peerDeviceLabel(peerCaps);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-overlay/70">
      <div className="rounded-xl bg-card px-8 py-6 text-center shadow-[0_0_0_1px_rgba(255,255,255,0.1)]">
        <p className="font-serif text-2xl">放到这里</p>
        <p className="mt-2 text-sm text-muted-foreground">
          {allow && device
            ? `对方是 ${device}，只接收 ${formatAllowText(allow)}`
            : "文件或整个文件夹都可以，只会读取音频"}
        </p>
      </div>
    </div>
  );
}

function Shell({
  openFiles,
  openFolder,
  createRoom,
  joinRoom,
  leaveRoom,
}: {
  openFiles: () => void;
  openFolder: () => void;
  createRoom: () => void;
  joinRoom: (code: string) => void;
  leaveRoom: () => void;
}) {
  const tracks = useListenStore((s) => s.tracks);
  const playback = useListenStore((s) => s.playback);
  const current = tracks.find((t) => t.id === playback.trackId);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [playlistDocked, setPlaylistDocked] = useState(false);
  const [playlistMotion, setPlaylistMotion] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const createdHere = useListenStore((s) => s.createdHere);
  const [inviteOpen, setInviteOpen] = useState(createdHere);
  const [joinOpen, setJoinOpen] = useState(false);

  useEffect(() => {
    try {
      setPlaylistDocked(localStorage.getItem("tongpin-playlist") === "1");
    } catch {
      /* private mode */
    }
    const id = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => setPlaylistMotion(true));
    });
    return () => window.cancelAnimationFrame(id);
  }, []);

  const notifyLayoutTransition = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("tongpin-layout-transition"));
    }
  };

  const setDocked = (next: boolean) => {
    notifyLayoutTransition();
    setPlaylistDocked(next);
    try {
      localStorage.setItem("tongpin-playlist", next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const togglePlaylist = () => {
    notifyLayoutTransition();
    if (typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches) {
      setDocked(!playlistDocked);
      return;
    }
    setPlaylistOpen(true);
  };

  return (
    <div
      className={cn(
        "app-shell desktop-listen page-enter mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:h-dvh lg:max-h-dvh lg:max-w-none lg:overflow-hidden lg:grid lg:grid-rows-[auto_minmax(0,1fr)_auto] lg:gap-y-2 lg:px-8 lg:pt-3 lg:pb-3",
        playlistDocked && "playlist-open",
        playlistMotion && "playlist-motion",
      )}
    >
      <Header
        playlistDocked={playlistDocked}
        onInvite={() => setInviteOpen(true)}
        onJoin={() => setJoinOpen(true)}
        onPlaylist={togglePlaylist}
        onScale={() => setScaleOpen(true)}
        onLeave={leaveRoom}
        createRoom={() => {
          createRoom();
          setInviteOpen(true);
        }}
      />

      <main className="flex min-h-0 flex-1 flex-col items-center py-4 lg:row-start-2 lg:overflow-hidden lg:py-0">
        <div className="stagger-in flex min-h-0 w-full max-w-lg flex-1 flex-col items-center">
          <div className="flex min-h-0 w-full flex-1 items-center justify-center">
            <ParticleRing
              seed={current?.seed ?? 1}
              playing={playback.playing && !!current}
              className="w-[min(86vw,28rem)] sm:w-[min(72vw,32rem)] lg:w-[min(60vmin,33rem)]"
            />
          </div>
          <div className="mt-auto flex w-full shrink-0 flex-col items-center pb-1 lg:pb-1">
            {current ? (
              <div className="mb-2 w-full px-2 text-center">
                {current.hasCover && getCoverUrl(current.id) ? (
                  <img
                    src={getCoverUrl(current.id)}
                    alt=""
                    className="mx-auto mb-2 size-16 rounded-2xl object-cover shadow-[0_8px_24px_-12px_rgba(0,0,0,0.55)]"
                  />
                ) : null}
                <h1 className="w-full truncate font-serif text-2xl leading-tight tracking-tight sm:text-3xl">
                  {current.title}
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  {current.artist}
                  {current.album ? ` · ${current.album}` : ""}
                </p>
                {current.genre || current.year ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[current.year, current.genre].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
                <AnalysisLine id={current.id} className="mt-1.5" />
                {formatAudioFormat(current) ? (
                  <p className="mt-1 font-mono text-xs tabular-nums tracking-wide text-muted-foreground">
                    {formatAudioFormat(current)}
                  </p>
                ) : null}
              </div>
            ) : null}
            <WorldClock compact={!!current} />
            <FormatLockNote className="mt-2 max-w-sm text-center lg:mt-1" />
            {!current ? (
              <>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
                  <Button onClick={openFiles}>
                    <Upload />
                    选择歌曲
                  </Button>
                  <Button variant="secondary" onClick={openFolder}>
                    <FolderOpen />
                    文件夹
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      const t = useListenStore.getState().ensureDemo();
                      useListenStore.getState().select(t.id);
                    }}
                  >
                    先听一段
                  </Button>
                </div>
                <DesktopHint />
              </>
            ) : null}
          </div>
        </div>
      </main>

      <aside className="playlist-dock hidden lg:row-start-2 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
        <div className="playlist-dock-inner">
          <PlaylistPanel openFiles={openFiles} openFolder={openFolder} onCollapse={() => setDocked(false)} />
          <ChatPanel />
        </div>
      </aside>

      <div className="sticky bottom-0 z-10 pt-2 lg:static lg:col-span-2 lg:row-start-3 lg:min-h-0 lg:pt-0">
        <Transport openFiles={openFiles} />
      </div>

      <MobilePlaylist
        open={playlistOpen}
        onOpenChange={setPlaylistOpen}
        openFiles={openFiles}
        openFolder={openFolder}
      />
      <VisualizerScaleDialog open={scaleOpen} onOpenChange={setScaleOpen} />
      <InviteDialog
        open={inviteOpen}
        onOpenChange={(v) => {
          setInviteOpen(v);
          if (!v) useListenStore.getState().setCreatedHere(false);
        }}
        createRoom={createRoom}
        onLeave={() => {
          setInviteOpen(false);
          leaveRoom();
        }}
      />
      <JoinDialog open={joinOpen} onOpenChange={setJoinOpen} onJoin={joinRoom} />
    </div>
  );
}

function Header({
  playlistDocked,
  onInvite,
  onJoin,
  onPlaylist,
  onScale,
  onLeave,
  createRoom,
}: {
  playlistDocked: boolean;
  onInvite: () => void;
  onJoin: () => void;
  onPlaylist: () => void;
  onScale: () => void;
  onLeave: () => void;
  createRoom: () => void;
}) {
  const roomCode = useListenStore((s) => s.roomCode);
  const meshConnected = useListenStore((s) => s.meshConnected);
  const meshFailed = useListenStore((s) => s.meshFailed);
  const peerNames = useListenStore((s) => s.peerNames);
  const name = useListenStore((s) => s.name);
  const names = Object.values(peerNames);
  const isWaiting = meshConnected === 0 && !!roomCode;
  const pairLabel =
    meshConnected > 0
      ? `${name} × ${names[0] ?? "对方"}`
      : meshFailed
        ? "连接失败"
        : isWaiting
          ? "等待对方加入"
          : "独自听";

  return (
    <header className="standalone-drag flex items-center gap-2 sm:gap-3 lg:col-span-2">
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "truncate font-serif text-lg tracking-tight",
            isWaiting ? "wait-shimmer" : meshConnected > 0 ? "text-foreground" : "text-muted-foreground",
          )}
        >
          {pairLabel}
        </p>
      </div>
      {meshFailed ? <span className="text-xs text-destructive">连接失败</span> : null}
      <Button
        variant="ghost"
        size="icon"
        onClick={onPlaylist}
        aria-label={playlistDocked ? "收起播放列表" : "展开播放列表"}
        aria-pressed={playlistDocked}
        title={playlistDocked ? "收起播放列表" : "展开播放列表"}
        className={cn(playlistDocked && "text-accent")}
      >
        {playlistDocked ? <PanelRightClose /> : <PanelRightOpen />}
      </Button>
      <VisualizerScaleButton onOpen={onScale} />
      <WallpaperButton />
      <MicButton />
      {roomCode ? (
        <>
          <Button variant="ghost" onClick={onLeave}>
            <LogOut />
            退出
          </Button>
          <Button variant="secondary" onClick={onInvite}>
            <Users />
            <span className="hidden font-mono tracking-[0.2em] sm:inline">{roomCode}</span>
            <span className="sm:hidden">邀请</span>
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" onClick={onJoin}>
            加入
          </Button>
          <Button variant="secondary" onClick={createRoom}>
            <Users />
            一起听
          </Button>
        </>
      )}
    </header>
  );
}

function VisualizerScaleButton({ onOpen }: { onOpen: () => void }) {
  const scale = useListenStore((s) => s.visualizerScale);
  const percent = Math.round(scale * 100);
  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={onOpen}
      aria-label="动效大小调节"
      title={`动效缩放大小（当前 ${percent}%）`}
      className="text-muted-foreground hover:text-foreground"
    >
      <SlidersHorizontal className="size-4" />
    </Button>
  );
}

function VisualizerScaleDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const scale = useListenStore((s) => s.visualizerScale);
  const setScale = useListenStore((s) => s.setVisualizerScale);
  const percent = Math.round(scale * 100);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>中间动效大小</DialogTitle>
          <DialogDescription>
            独立调节中央光环与粒子动效的缩放比例。其他界面元素保持自适应。
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 py-2">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">动效缩放</span>
            <span className="font-mono text-sm font-semibold">{percent}%</span>
          </div>
          <Slider
            min={0.4}
            max={1.3}
            step={0.05}
            value={[scale]}
            onValueChange={(val) => setScale(val[0] ?? 0.85)}
          />
          <div className="grid grid-cols-3 gap-2 pt-1">
            <Button
              variant={scale <= 0.65 ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setScale(0.6)}
            >
              紧凑 60%
            </Button>
            <Button
              variant={scale >= 0.8 && scale <= 0.9 ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setScale(0.85)}
            >
              标准 85%
            </Button>
            <Button
              variant={scale >= 1.05 ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setScale(1.1)}
            >
              饱满 110%
            </Button>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-1"
            onClick={() => setScale(0.85)}
          >
            恢复默认大小 (85%)
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Transport({ openFiles }: { openFiles: () => void }) {
  const playback = useListenStore((s) => s.playback);
  const tracks = useListenStore((s) => s.tracks);
  const current = tracks.find((t) => t.id === playback.trackId);
  const shuffle = useListenStore((s) => s.shuffle);
  const repeat = useListenStore((s) => s.repeat);
  const volume = useListenStore((s) => s.volume);
  const [seeking, setSeeking] = useState<number | null>(null);
  const duration = current?.duration ?? 0;
  const pos = seeking ?? playback.position;
  const waiting = current && current.ready < 1;
  const meshConnected = useListenStore((s) => s.meshConnected);
  const gapUntil = useListenStore((s) => s.gapUntil);
  const [gapLeft, setGapLeft] = useState(0);

  useEffect(() => {
    if (!gapUntil) {
      setGapLeft(0);
      return;
    }
    const tick = () => setGapLeft(Math.max(0, Math.ceil((gapUntil - getSyncedNow()) / 1000)));
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [gapUntil]);

  return (
    <section className="glass mt-2 rounded-[28px] px-4 py-2.5 sm:px-5 lg:mt-0 lg:py-2">
      <div className="flex items-center gap-2 sm:gap-3">
        <span className="w-10 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatTime(pos)}
        </span>
        <Waveform
          trackId={current?.id}
          position={pos}
          duration={duration}
          playing={!!playback.playing && !!current}
          disabled={!current || !!waiting}
          onScrub={(t) => setSeeking(t)}
          onCommit={(t) => {
            useListenStore.getState().seek(t);
            setSeeking(null);
          }}
        />
        <span className="w-10 font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatTime(duration)}
        </span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <div className="flex w-24 items-center gap-1">
          <IconTip label={shuffle ? "随机开" : "随机关"}>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-pressed={shuffle}
              className={cn(shuffle && "text-accent")}
              onClick={() => useListenStore.getState().toggleShuffle()}
            >
              <Shuffle />
            </Button>
          </IconTip>
          <IconTip label={repeatLabel(repeat)}>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => useListenStore.getState().cycleRepeat()}
              className={cn(repeat !== "off" && "text-accent")}
            >
              {repeat === "one" ? <Repeat1 /> : <Repeat />}
            </Button>
          </IconTip>
        </div>
        <div className="flex items-center gap-1 sm:gap-2">
          <Button
            variant="ghost"
            size="icon"
            aria-label="上一首"
            onClick={() => useListenStore.getState().prev()}
            disabled={!current}
          >
            <SkipBack />
          </Button>
          <Button
            size="icon"
            className="play-orb size-12 rounded-full"
            aria-label={playback.playing ? "暂停" : "播放"}
            onClick={() => {
              if (!current) {
                openFiles();
                return;
              }
              useListenStore.getState().toggle();
            }}
          >
            {playback.playing ? <Pause className="size-5" /> : <Play className="size-5 translate-x-px" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="下一首"
            onClick={() => useListenStore.getState().next()}
            disabled={!current}
          >
            <SkipForward />
          </Button>
        </div>
        <div className="flex w-28 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={volume === 0 ? "取消静音" : "静音"}
            onClick={() => useListenStore.getState().setVolume(volume === 0 ? 0.9 : 0)}
          >
            {volume === 0 ? <VolumeX /> : <Volume2 />}
          </Button>
          <Slider
            max={1}
            step={0.01}
            value={[volume]}
            onValueChange={(v) => useListenStore.getState().setVolume(v[0] ?? 0)}
            className="hidden sm:flex"
          />
        </div>
      </div>
      {waiting ? (
        <p className="mt-1 text-center text-xs text-muted-foreground">
          {meshConnected > 0 && (current.ready || 0) <= 0.01
            ? "跟听中 · 正在接收高清音频文件"
            : `正在传送音频 ${Math.round((current.ready || 0) * 100)}%`}
        </p>
      ) : gapLeft > 0 ? (
        <p className="mt-1 text-center font-mono text-xs tabular-nums text-muted-foreground">
          间隙 {gapLeft} 秒后播放下一首
        </p>
      ) : meshConnected > 0 ? (
        <p className="mt-1 text-center text-xs text-muted-foreground">两边都可以暂停和切歌</p>
      ) : null}
    </section>
  );
}

function PlaylistPanel({
  openFiles,
  openFolder,
  onCollapse,
}: {
  openFiles: () => void;
  openFolder: () => void;
  onCollapse?: () => void;
}) {
  const tracks = useListenStore((s) => s.tracks);
  const playback = useListenStore((s) => s.playback);

  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-[28px] glass p-3">
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground">播放列表</p>
        <div className="flex items-center">
          {onCollapse ? (
            <Button variant="ghost" size="icon" className="hidden lg:inline-flex" onClick={onCollapse} aria-label="收起播放列表" title="收起">
              <PanelRightClose />
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onClick={openFolder}>
            <FolderOpen />
            文件夹
          </Button>
          <Button variant="ghost" size="sm" onClick={openFiles}>
            <Upload />
            添加
          </Button>
        </div>
      </div>
      <FormatLockNote />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tracks.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">
            还没有歌曲。拖入文件或文件夹，或按 Ctrl+O。
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {tracks.map((t) => (
              <TrackRow key={t.id} track={t} active={t.id === playback.trackId} playing={playback.playing} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function FormatLockNote({ className }: { className?: string }) {
  const peerCaps = useListenStore((s) => s.peerCaps);
  const allow = mobileAllowList(peerCaps);
  const device = peerDeviceLabel(peerCaps);
  if (!allow || !device) return null;
  return (
    <p className={cn("px-1 pb-2 text-[11px] leading-relaxed text-muted-foreground", className)}>
      对方是 {device}，只能加入 {formatAllowText(allow)}
    </p>
  );
}

function WallpaperLayer() {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const refresh = () => {
      const value = loadWallpaper();
      setSrc(value);
      applySceneBackground(value);
    };
    refresh();
    void hydrateWallpaper().then((persisted) => {
      if (persisted !== loadWallpaper() || persisted) {
        setSrc(persisted);
        applySceneBackground(persisted);
      }
    });
    window.addEventListener("tongpin-wallpaper", refresh);
    return () => window.removeEventListener("tongpin-wallpaper", refresh);
  }, []);
  if (!src) return null;
  return (
    <div className="wallpaper-layer">
      <img
        src={src}
        alt=""
        onLoad={() => window.dispatchEvent(new Event("tongpin-wallpaper"))}
      />
      <div className="wallpaper-scrim" />
    </div>
  );
}

function MicButton() {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => onMicChange(() => setOn(micEnabled())), []);

  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={on}
      aria-label={on ? "关闭环境音律动" : "环境音律动（仅驱动本地动效）"}
      title={on ? "关闭环境音律动" : "环境音律动（仅驱动本地光环动效，不开启语音通话）"}
      className={cn(on && "text-accent")}
      disabled={busy}
      onClick={() => {
        if (busy) return;
        setBusy(true);
        if (on) {
          stopMic();
          setBusy(false);
          toast("已关闭环境音律动");
          return;
        }
        void startMic()
          .then(() => toast("已开启环境音律动（仅驱动本地画面，不传输语音）"))
          .catch(() => toast("无法打开麦克风，请检查浏览器权限"))
          .finally(() => setBusy(false));
      }}
    >
      <AudioLines />
    </Button>
  );
}

function WallpaperButton() {
  const ref = useRef<HTMLInputElement>(null);
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(Boolean(loadWallpaper()));
    void hydrateWallpaper().then((val) => setOn(Boolean(val)));
    const refresh = () => setOn(Boolean(loadWallpaper()));
    window.addEventListener("tongpin-wallpaper", refresh);
    return () => window.removeEventListener("tongpin-wallpaper", refresh);
  }, []);

  const apply = (data: string | null) => {
    try {
      saveWallpaper(data);
      window.dispatchEvent(new Event("tongpin-wallpaper"));
      if (data === null) toast("已恢复默认背景");
    } catch {
      toast("壁纸太大了，请换一张小一点的图");
    }
  };

  return (
    <div className="flex items-center gap-0.5">
      <input
        ref={ref}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.currentTarget.value = "";
          if (!file) return;
          void encodeWallpaper(file)
            .then((data) => apply(data))
            .catch(() => toast("无法读取这张图片"));
        }}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label={on ? "更换壁纸" : "自定义壁纸"}
        title={on ? "更换壁纸（右键或点旁侧按钮清除）" : "自定义壁纸"}
        className={cn(on && "text-accent")}
        onClick={() => ref.current?.click()}
        onContextMenu={(e) => {
          e.preventDefault();
          apply(null);
        }}
      >
        <ImagePlus />
      </Button>
      {on ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="清除自定义壁纸"
          title="清除自定义壁纸"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => apply(null)}
        >
          <X className="size-3.5" />
        </Button>
      ) : null}
    </div>
  );
}

function TrackRow({ track, active, playing }: { track: Track; active: boolean; playing: boolean }) {
  return (
    <li className="group flex items-center gap-1 rounded-md pr-1 transition-colors duration-150 hover:bg-muted/60">
      <button
        type="button"
        onClick={() => useListenStore.getState().select(track.id)}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left",
          active && "bg-muted",
        )}
      >
        {track.hasCover && getCoverUrl(track.id) ? (
          <img src={getCoverUrl(track.id)} alt="" className="size-11 shrink-0 rounded-lg object-cover" />
        ) : (
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              active && playing ? "bg-accent" : "bg-foreground/20",
            )}
          />
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm">{track.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{track.artist}</span>
          {track.album ? (
            <span className="block truncate text-xs text-muted-foreground">{track.album}</span>
          ) : null}
          {track.ready < 1 ? (
            <span className="block text-xs text-muted-foreground">传送 {Math.round(track.ready * 100)}%</span>
          ) : null}
          <TrackAnalysisHint id={track.id} />
          {formatAudioFormat(track) ? (
            <span className="mt-0.5 block font-mono text-xs tabular-nums leading-snug text-muted-foreground">
              {formatAudioFormat(track)}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 self-start pt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
          {track.duration > 0 ? formatTime(track.duration) : formatBytes(track.size)}
        </span>
      </button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`移除 ${track.title}`}
        title="从列表移除"
        className="shrink-0 opacity-60 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100"
        onClick={(e) => {
          e.stopPropagation();
          removeTrackEverywhere(track.id);
        }}
      >
        <X className="size-3.5" />
      </Button>
    </li>
  );
}

function useAnalysis(id: string | undefined, autoRequest = false) {
  const [info, setInfo] = useState<TrackAnalysis | undefined>(() => getAnalysis(id));
  useEffect(() => {
    setInfo(getAnalysis(id));
    if (id && autoRequest) requestAnalysis(id);
    return subscribeAnalysis(() => setInfo(getAnalysis(id)));
  }, [id, autoRequest]);
  return info;
}

function AnalysisLine({ id, className }: { id: string; className?: string }) {
  const info = useAnalysis(id, true);
  const label = formatAnalysis(info);
  if (!label) return null;
  const mix = formatCamelotHint(info);
  const analyzing = info?.status === "queued" || info?.status === "running";
  return (
    <div className={cn("flex items-center justify-center gap-2.5", className)}>
      {info?.status === "done" ? <CamelotWheel keyName={info.key} scale={info.scale} /> : null}
      <div className="min-w-0 text-left">
        <p
          className={cn(
            "font-mono text-xs tabular-nums tracking-wide text-muted-foreground",
            analyzing && "wait-shimmer",
          )}
        >
          {label}
        </p>
        {mix ? <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground/80">{mix}</p> : null}
      </div>
    </div>
  );
}

function TrackAnalysisHint({ id }: { id: string }) {
  const info = useAnalysis(id, false);
  const label = formatAnalysis(info);
  if (!label) return null;
  return <span className="mt-0.5 block truncate font-mono text-[11px] tabular-nums text-muted-foreground">{label}</span>;
}

function ChatPanel() {
  const meshConnected = useListenStore((s) => s.meshConnected);
  const chat = useListenStore((s) => s.chat);
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.length]);

  if (meshConnected === 0) {
    return (
      <p className="mt-3 px-1 text-xs leading-relaxed text-muted-foreground">
        文件经系统选择器读取，只在两台设备之间传送。Windows 与 Fedora Silverblue 都可打开同一链接。
      </p>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendChat(text);
    setText("");
  };

  return (
    <div className="mt-3 flex h-44 flex-col rounded-xl bg-card/60 p-3 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]">
      <p className="pb-2 text-xs font-medium tracking-wide text-muted-foreground">对话</p>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
        {chat.length === 0 ? (
          <p className="text-xs text-muted-foreground">说一句正在听的感受。</p>
        ) : (
          chat.map((line) => (
            <p key={line.id} className="text-xs leading-relaxed">
              <span className="text-muted-foreground">{line.name} </span>
              {line.text}
            </p>
          ))
        )}
        <div ref={endRef} />
      </div>
      <form onSubmit={onSubmit} className="mt-2 flex gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="写一句"
          className="h-9"
          maxLength={240}
        />
        <Button type="submit" size="sm" variant="secondary" disabled={!text.trim()}>
          发送
        </Button>
      </form>
    </div>
  );
}

function MobilePlaylist({
  open,
  onOpenChange,
  openFiles,
  openFolder,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openFiles: () => void;
  openFolder: () => void;
}) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-overlay/70" />
        <Drawer.Content className="fixed inset-x-0 bottom-0 z-50 flex h-[80dvh] flex-col rounded-t-xl bg-card p-4 shadow-[0_0_0_1px_rgba(255,255,255,0.08)]">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-foreground/20" />
          <Drawer.Title className="sr-only">播放列表</Drawer.Title>
          <PlaylistPanel openFiles={openFiles} openFolder={openFolder} />
          <ChatPanel />
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  createRoom,
  onLeave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  createRoom: () => void;
  onLeave: () => void;
}) {
  const roomCode = useListenStore((s) => s.roomCode);
  const name = useListenStore((s) => s.name);
  const meshConnected = useListenStore((s) => s.meshConnected);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [nameDraft, setNameDraft] = useState(name);

  useEffect(() => {
    if (open) setNameDraft(name);
  }, [open, name]);

  const code = roomCode ?? "";
  const shareUrl = typeof window !== "undefined" && code ? `${window.location.origin}/r/${code}` : "";

  const copy = async (kind: "code" | "link") => {
    if (!(await copyText(kind === "code" ? code : shareUrl))) {
      toast("复制失败，请手动选择");
      return;
    }
    setCopied(kind);
    setTimeout(() => setCopied(null), 1600);
  };

  const share = async () => {
    const result = await shareLink("一起来听", shareUrl);
    if (result === "copied") {
      setCopied("link");
      setTimeout(() => setCopied(null), 1600);
      toast("链接已复制");
    } else if (result === "failed") toast("无法分享，请复制链接");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>邀请一起听</DialogTitle>
          <DialogDescription>
            把房间号或链接发给对方。请对方用 Safari / Chrome 打开同一发布页，不要打开对话预览。文件只在你们之间传送。
          </DialogDescription>
        </DialogHeader>
        {!roomCode ? (
          <Button onClick={createRoom}>创建房间</Button>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-center font-mono text-3xl tracking-[0.35em]">{code}</p>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => void copy("code")}>
                {copied === "code" ? <Check /> : <Copy />}
                复制房间号
              </Button>
              <Button variant="secondary" className="flex-1" onClick={() => void copy("link")}>
                {copied === "link" ? <Check /> : <Link2 />}
                复制链接
              </Button>
            </div>
            <Button variant="ghost" onClick={() => void share()}>
              <Share2 />
              系统分享
            </Button>
            <div className="flex gap-2">
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={24}
                aria-label="我的名字"
              />
              <Button
                variant="secondary"
                onClick={() => {
                  useListenStore.getState().setName(nameDraft);
                  toast("署名已更新");
                }}
              >
                署名
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {meshConnected > 0 ? "对方已在房间里。" : "等待对方打开链接或输入房间号。"}
            </p>
            <Button variant="ghost" onClick={onLeave}>
              <LogOut />
              退出房间
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function JoinDialog({
  open,
  onOpenChange,
  onJoin,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJoin: (code: string) => void;
}) {
  const [code, setCode] = useState("");
  const [name, setName] = useState(useListenStore.getState().name);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>加入房间</DialogTitle>
          <DialogDescription>输入对方分享的房间号，或直接粘贴邀请链接。</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            useListenStore.getState().setName(name);
            onJoin(code);
            onOpenChange(false);
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="你的名字" maxLength={24} />
          <Input
            value={code}
            onChange={(e) => setCode(parseRoomInput(e.target.value))}
            placeholder="房间号或链接"
            className="font-mono tracking-[0.28em] uppercase"
            autoFocus
            autoCapitalize="characters"
            autoCorrect="off"
            enterKeyHint="go"
            inputMode="text"
          />
          <Button type="submit" disabled={code.length < 4}>
            进入
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GestureGate() {
  if (!useListenStore((s) => s.needsGesture)) return null;
  return (
    <button
      type="button"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-overlay/80"
      onClick={() => useListenStore.getState().play()}
    >
      <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Play className="size-7 translate-x-px" />
      </span>
      <span className="font-serif text-2xl">点按开始同步</span>
      <span className="text-sm text-muted-foreground">浏览器需要一次点击才能播放声音</span>
    </button>
  );
}

function IconTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function repeatLabel(mode: RepeatMode) {
  if (mode === "one") return "单曲循环";
  if (mode === "all") return "列表循环";
  return "循环关";
}

function DesktopHint() {
  const [hint, setHint] = useState<string | null>(null);
  const peerCaps = useListenStore((s) => s.peerCaps);
  const allow = mobileAllowList(peerCaps);
  const device = peerDeviceLabel(peerCaps);

  useEffect(() => {
    const env = detectDesktop();
    if (device && allow) {
      setHint(`对方是 ${device}，本机只能加入 ${formatAllowText(allow)}`);
      return;
    }
    if (env.isStandalone) {
      setHint("已作为桌面窗口运行，文件只在本地读取");
      return;
    }
    if (env.os === "windows") {
      setHint("Ctrl+O 选文件 · Ctrl+Shift+O 选文件夹 · 可从资源管理器拖入");
    } else if (env.os === "linux") {
      setHint("Ctrl+O 选文件 · Ctrl+Shift+O 选文件夹 · 可从文件拖入，无需改装系统");
    } else {
      setHint("Ctrl+O 选文件 · Ctrl+Shift+O 选文件夹 · 也可拖入文件夹");
    }
  }, [allow, device]);
  if (!hint) return null;
  return <p className="mt-2 max-w-sm text-center text-xs leading-relaxed text-muted-foreground">{hint}</p>;
}
