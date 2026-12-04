import { useNavigate } from "@tanstack/react-router";
import {
  Check,
  Copy,
  FolderOpen,
  ImagePlus,
  Link2,
  ListMusic,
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
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
import { MediaMonitorDialog } from "./media-monitor-dialog";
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
      if (e.defaultPrevented) return;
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
      if (e.code === "Space" && !target?.closest("button, a, [role=button], [role=tab]")) {
        if (s.tracks.length === 0) return;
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
  const [desktop, setDesktop] = useState(false);
  const visualizerRegion = useRef<HTMLDivElement>(null);
  const [playlistOpen, setPlaylistOpen] = useState(false);
  const [playlistDocked, setPlaylistDocked] = useState(false);
  const [playlistMotion, setPlaylistMotion] = useState(false);
  const [scaleOpen, setScaleOpen] = useState(false);
  const createdHere = useListenStore((s) => s.createdHere);
  const [inviteOpen, setInviteOpen] = useState(createdHere);
  const [joinOpen, setJoinOpen] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(min-width: 64rem)");
    const update = () => {
      setDesktop(media.matches);
      if (media.matches) setPlaylistOpen(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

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

  const notifyLayoutTransition = useCallback(() => {
    window.dispatchEvent(new CustomEvent("tongpin-layout-transition"));
  }, []);

  useEffect(() => {
    const region = visualizerRegion.current;
    if (!desktop || !region) return;
    const observer = new ResizeObserver(notifyLayoutTransition);
    observer.observe(region);
    return () => observer.disconnect();
  }, [desktop, notifyLayoutTransition]);

  const setDocked = (next: boolean) => {
    notifyLayoutTransition();
    setPlaylistDocked(next);
    try {
      localStorage.setItem("tongpin-playlist", next ? "1" : "0");
    } catch {
      /* ignore */
    }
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
        onPlaylist={() => setDocked(!playlistDocked)}
        onScale={() => setScaleOpen(true)}
        onLeave={leaveRoom}
        createRoom={() => {
          createRoom();
          setInviteOpen(true);
        }}
      />

      <main className="flex min-h-0 flex-1 flex-col items-center py-4 lg:row-start-2 lg:overflow-hidden lg:py-0">
        <div className="stagger-in flex min-h-0 w-full max-w-lg flex-1 flex-col items-center">
          <div ref={visualizerRegion} className="flex min-h-0 w-full flex-1 items-center justify-center lg:pt-4">
            <ParticleRing
              seed={current?.seed ?? 1}
              playing={playback.playing && !!current}
              className="w-[min(86vw,28rem)] sm:w-[min(72vw,32rem)] lg:w-[min(60vmin,33rem)]"
            />
          </div>
          <div className="mt-auto flex w-full shrink-0 flex-col items-center pb-1 lg:pb-1">
            {current ? (
              <div className="mb-2 w-full px-2 text-center lg:mb-1">
                {current.hasCover && getCoverUrl(current.id) ? (
                  <img
                    src={getCoverUrl(current.id)}
                    alt=""
                    className="mx-auto mb-2 size-16 rounded-2xl object-cover shadow-[0_8px_24px_-12px_rgba(0,0,0,0.55)] lg:hidden"
                  />
                ) : null}
                <h1
                  className="w-full truncate font-serif text-2xl leading-tight tracking-tight sm:text-3xl"
                  title={current.title}
                >
                  {current.title}
                </h1>
                <p className="mt-1 text-sm text-muted-foreground lg:truncate">
                  {current.artist}
                  {current.album ? ` · ${current.album}` : ""}
                </p>
                {current.genre || current.year ? (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {[current.year, current.genre].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
                <AnalysisLine id={current.id} audioFormat={formatAudioFormat(current)} />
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
                  <Button variant="secondary" className="hidden lg:inline-flex" onClick={openFolder}>
                    <FolderOpen />
                    文件夹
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

      <div className="sticky bottom-[env(safe-area-inset-bottom)] z-10 pt-2 lg:static lg:col-span-2 lg:row-start-3 lg:min-h-0 lg:pt-0">
        <Transport desktop={desktop} openFiles={openFiles} onPlaylist={() => setPlaylistOpen(true)} />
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
      <JoinDialog compact={!desktop} open={joinOpen} onOpenChange={setJoinOpen} onJoin={joinRoom} />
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
    <header className="standalone-drag flex items-center gap-1 sm:gap-3 lg:col-span-2">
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
      {meshFailed ? <span className="hidden text-xs text-destructive lg:inline">连接失败</span> : null}
      <Button
        variant="ghost"
        size="icon"
        onClick={onPlaylist}
        aria-label={playlistDocked ? "收起播放列表" : "展开播放列表"}
        aria-pressed={playlistDocked}
        title={playlistDocked ? "收起播放列表" : "展开播放列表"}
        className={cn("hidden lg:inline-flex", playlistDocked && "text-accent")}
      >
        {playlistDocked ? <PanelRightClose /> : <PanelRightOpen />}
      </Button>
      <div className="hidden items-center gap-3 lg:flex">
        <VisualizerScaleButton onOpen={onScale} />
        <WallpaperButton />
      </div>
      <Button
        variant="ghost"
        size="icon"
        onClick={onScale}
        aria-label="画面设置"
        className="lg:hidden"
      >
        <SlidersHorizontal />
      </Button>
      <MediaMonitorDialog />
      {roomCode ? (
        <>
          <Button variant="ghost" className="hidden lg:inline-flex" onClick={onLeave}>
            <LogOut />
            退出
          </Button>
          <Button variant="secondary" onClick={onInvite}>
            <Users />
            <span className="hidden font-mono tracking-[0.2em] sm:inline">{roomCode}</span>
            <span className="sm:hidden">房间</span>
          </Button>
        </>
      ) : (
        <>
          <Button variant="ghost" className="px-3 sm:px-4" onClick={onJoin}>
            加入
          </Button>
          <Button variant="secondary" className="gap-1.5 px-3 sm:gap-2 sm:px-4" onClick={createRoom}>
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
      <DialogContent className="lg:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            <span className="lg:hidden">画面设置</span>
            <span className="hidden lg:inline">中间动效大小</span>
          </DialogTitle>
          <DialogDescription>
            <span className="lg:hidden">调整中央动效大小。</span>
            <span className="hidden lg:inline">独立调节中央光环与粒子动效的缩放比例。其他界面元素保持自适应。</span>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 py-2">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted-foreground">动效缩放</span>
            <span className="font-mono text-sm font-semibold">{percent}%</span>
          </div>
          <Slider
            aria-label="动效缩放"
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
              className="max-lg:h-11"
              onClick={() => setScale(0.6)}
            >
              紧凑 60%
            </Button>
            <Button
              variant={scale >= 0.8 && scale <= 0.9 ? "secondary" : "ghost"}
              size="sm"
              className="max-lg:h-11"
              onClick={() => setScale(0.85)}
            >
              标准 85%
            </Button>
            <Button
              variant={scale >= 1.05 ? "secondary" : "ghost"}
              size="sm"
              className="max-lg:h-11"
              onClick={() => setScale(1.1)}
            >
              饱满 110%
            </Button>
          </div>
          <Button
            variant="outline"
            size="sm"
            className="mt-1 max-lg:h-11"
            onClick={() => setScale(0.85)}
          >
            恢复默认大小 (85%)
          </Button>
          <div className="border-t border-border pt-3 lg:hidden">
            <WallpaperButton withLabel />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PlaybackModes({ labels = false }: { labels?: boolean }) {
  const shuffle = useListenStore((s) => s.shuffle);
  const repeat = useListenStore((s) => s.repeat);
  return (
    <div className="flex items-center gap-1">
      <IconTip label={shuffle ? "随机开" : "随机关"}>
        <Button
          variant="ghost"
          size={labels ? "default" : "icon-sm"}
          aria-label="随机播放"
          aria-pressed={shuffle}
          className={cn(shuffle && "text-accent")}
          onClick={() => useListenStore.getState().toggleShuffle()}
        >
          <Shuffle />
          {labels && (shuffle ? "随机播放" : "顺序播放")}
        </Button>
      </IconTip>
      <IconTip label={repeatLabel(repeat)}>
        <Button
          variant="ghost"
          size={labels ? "default" : "icon-sm"}
          aria-label={repeatLabel(repeat)}
          onClick={() => useListenStore.getState().cycleRepeat()}
          className={cn(repeat !== "off" && "text-accent")}
        >
          {repeat === "one" ? <Repeat1 /> : <Repeat />}
          {labels && repeatLabel(repeat)}
        </Button>
      </IconTip>
    </div>
  );
}

function Transport({ desktop, openFiles, onPlaylist }: {
  desktop: boolean;
  openFiles: () => void;
  onPlaylist: () => void;
}) {
  const playback = useListenStore((s) => s.playback);
  const tracks = useListenStore((s) => s.tracks);
  const current = tracks.find((t) => t.id === playback.trackId);
  const volume = useListenStore((s) => s.volume);
  const lastVolume = useRef(0.9);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [seeking, setSeeking] = useState<number | null>(null);
  const cancelSeek = useCallback(() => setSeeking(null), []);
  const duration = current?.duration ?? 0;
  const pos = seeking ?? playback.position;
  const waiting = current && current.ready < 1;
  const roomCode = useListenStore((s) => s.roomCode);
  const waitingForRoom = !!roomCode && playback.playing && playback.startAt === null;
  const meshConnected = useListenStore((s) => s.meshConnected);
  const gapUntil = useListenStore((s) => s.gapUntil);
  const [gapLeft, setGapLeft] = useState(0);

  useEffect(() => {
    if (volume > 0) lastVolume.current = volume;
  }, [volume]);

  useEffect(() => {
    if (desktop) setVolumeOpen(false);
  }, [desktop]);

  const toggleMute = () => {
    if (volume > 0) lastVolume.current = volume;
    useListenStore.getState().setVolume(volume === 0 ? lastVolume.current : 0);
  };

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
    <section aria-label="播放器" className="glass mt-2 rounded-xl px-3 py-2.5 sm:px-5 lg:mt-0 lg:rounded-[28px] lg:py-2">
      <div className="flex items-center gap-2 sm:gap-3">
        <span className="w-10 text-right font-mono text-[11px] tabular-nums text-muted-foreground lg:pb-3">
          {formatTime(pos)}
        </span>
        <Waveform
          trackId={current?.id}
          position={pos}
          duration={duration}
          playing={playback.playing && !!current && (desktop || (!waitingForRoom && !waiting))}
          disabled={duration <= 0 || (!!waiting && meshConnected === 0)}
          allowZoom={desktop}
          onScrub={(t) => setSeeking(t)}
          onCancel={cancelSeek}
          onCommit={(t) => {
            useListenStore.getState().seek(t);
            setSeeking(null);
          }}
        />
      </div>
      <div className="mt-1 grid grid-cols-[1fr_auto_1fr] items-center gap-1 lg:flex lg:justify-between lg:gap-2">
        <div className="justify-self-start lg:w-24">
          <Button
            id="mobile-playlist-toggle"
            variant="ghost"
            size="icon"
            className="lg:hidden"
            onClick={onPlaylist}
            aria-label="打开播放列表"
          >
            <ListMusic />
          </Button>
          <div className="hidden lg:block">
            <PlaybackModes />
          </div>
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
            className="play-orb size-14 rounded-full lg:size-12"
            aria-label={!current && !desktop ? "打开音频文件" : waitingForRoom ? "取消等待" : playback.playing ? "暂停" : "播放"}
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
        <Button
          variant="ghost"
          size="icon"
          className="justify-self-end lg:hidden"
          aria-label="音量"
          aria-expanded={volumeOpen}
          aria-controls="mobile-volume"
          onClick={() => setVolumeOpen(!volumeOpen)}
        >
          {volume === 0 ? <VolumeX /> : <Volume2 />}
        </Button>
        <div className="hidden w-28 items-center gap-1 justify-self-end lg:flex">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={volume === 0 ? "取消静音" : "静音"}
            onClick={() => useListenStore.getState().setVolume(volume === 0 ? 0.9 : 0)}
          >
            {volume === 0 ? <VolumeX /> : <Volume2 />}
          </Button>
          <Slider
            aria-label="播放音量"
            max={1}
            step={0.01}
            value={[volume]}
            onValueChange={(v) => useListenStore.getState().setVolume(v[0] ?? 0)}
          />
        </div>
      </div>
      {volumeOpen && (
        <div id="mobile-volume" className="mt-1 flex items-center gap-3 border-t border-border lg:hidden">
          <Button variant="ghost" size="icon" aria-label={volume === 0 ? "取消静音" : "静音"} onClick={toggleMute}>
            {volume === 0 ? <VolumeX /> : <Volume2 />}
          </Button>
          <Slider
            aria-label="播放音量"
            className="min-h-11"
            max={1}
            step={0.01}
            value={[volume]}
            onValueChange={(v) => useListenStore.getState().setVolume(v[0] ?? 0)}
          />
          <span aria-hidden="true" className="min-w-10 text-right font-mono text-xs text-muted-foreground">
            {Math.round(volume * 100)}%
          </span>
        </div>
      )}
      {waiting ? (
        <p className="mt-1 text-center text-xs text-muted-foreground">
          {meshConnected === 0 ? "等待对方重新连接" : current.ready === 0
            ? "正在等待音频"
            : `正在接收原始音频 ${Math.round(current.ready * 100)}%`}
        </p>
      ) : waitingForRoom ? (
        <p className="mt-1 text-center text-xs text-muted-foreground" role="status">
          {meshConnected === 0 ? "等待对方加入" : "等待双方就绪后同时播放"}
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
  onTrackSelect,
}: {
  openFiles: () => void;
  openFolder: () => void;
  onCollapse?: () => void;
  onTrackSelect?: () => void;
}) {
  const tracks = useListenStore((s) => s.tracks);
  const playback = useListenStore((s) => s.playback);

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", !onTrackSelect && "rounded-[28px] glass p-3")}>
      <div className={cn("flex items-center gap-2 pb-2", onTrackSelect ? "justify-end" : "justify-between px-1")}>
        {!onTrackSelect && (
          <p className="text-xs font-medium tracking-wide text-muted-foreground">播放列表</p>
        )}
        <div className="flex items-center">
          {onCollapse ? (
            <Button variant="ghost" size="icon" className="hidden lg:inline-flex" onClick={onCollapse} aria-label="收起播放列表" title="收起">
              <PanelRightClose />
            </Button>
          ) : null}
          <Button variant="ghost" size={onTrackSelect ? "default" : "sm"} onClick={openFolder}>
            <FolderOpen />
            文件夹
          </Button>
          <Button variant={onTrackSelect ? "secondary" : "ghost"} size={onTrackSelect ? "default" : "sm"} onClick={openFiles}>
            <Upload />
            添加
          </Button>
        </div>
      </div>
      <FormatLockNote />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {tracks.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">
            {onTrackSelect ? "还没有歌曲，点「添加」选择音频文件。" : "还没有歌曲。拖入文件或文件夹，或按 Ctrl+O。"}
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {tracks.map((t) => (
              <TrackRow key={t.id} track={t} active={t.id === playback.trackId} playing={playback.playing} onSelect={onTrackSelect} />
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

function WallpaperButton({ withLabel = false }: { withLabel?: boolean }) {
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
        size={withLabel ? "default" : "icon"}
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
        {withLabel && (on ? "更换壁纸" : "自定义壁纸")}
      </Button>
      {on ? (
        <Button
          variant="ghost"
          size={withLabel ? "default" : "icon-sm"}
          aria-label="清除自定义壁纸"
          title="清除自定义壁纸"
          className="text-muted-foreground hover:text-foreground"
          onClick={() => apply(null)}
        >
          <X className="size-3.5" />
          {withLabel && "清除"}
        </Button>
      ) : null}
    </div>
  );
}

function TrackRow({ track, active, playing, onSelect }: {
  track: Track;
  active: boolean;
  playing: boolean;
  onSelect?: () => void;
}) {
  return (
    <li className="group flex items-center gap-1 rounded-md pr-1 transition-colors duration-150 hover:bg-muted/60">
      <button
        type="button"
        onClick={() => {
          useListenStore.getState().select(track.id);
          onSelect?.();
        }}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left",
          onSelect && "min-h-11",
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
        size={onSelect ? "icon" : "icon-sm"}
        aria-label={`移除 ${track.title}`}
        title="从列表移除"
        className={cn("shrink-0 opacity-60 focus:opacity-100", !onSelect && "sm:opacity-0 sm:group-hover:opacity-100")}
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

function AnalysisLine({ id, audioFormat }: { id: string; audioFormat: string }) {
  const info = useAnalysis(id, true);
  const label = formatAnalysis(info);
  if (!label && !audioFormat) return null;
  const mix = formatCamelotHint(info);
  const analyzing = info?.status === "queued" || info?.status === "running";
  return (
    <>
      <div className={cn(
        "mt-1.5 items-center justify-center gap-2.5 lg:mx-auto lg:flex lg:w-fit lg:max-w-full lg:rounded-lg lg:bg-card lg:px-3 lg:py-1",
        label ? "flex" : "hidden",
      )}>
        {info?.status === "done" ? <CamelotWheel keyName={info.key} scale={info.scale} /> : null}
        <div className="min-w-0 text-left">
          {label && (
            <p className={cn(
              "font-mono text-xs tabular-nums tracking-wide text-muted-foreground lg:text-sm lg:text-foreground",
              analyzing && "wait-shimmer",
            )}>
              {label}
            </p>
          )}
          {mix && (
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground/80 lg:text-xs lg:text-muted-foreground">
              {mix}
            </p>
          )}
          {audioFormat && (
            <p className="mt-0.5 hidden font-mono text-xs tabular-nums tracking-wide text-muted-foreground lg:block">
              {audioFormat}
            </p>
          )}
        </div>
      </div>
      {audioFormat && (
        <p className="mt-1 font-mono text-xs tabular-nums tracking-wide text-muted-foreground lg:hidden">
          {audioFormat}
        </p>
      )}
    </>
  );
}

function TrackAnalysisHint({ id }: { id: string }) {
  const info = useAnalysis(id, false);
  const label = formatAnalysis(info);
  if (!label) return null;
  return <span className="mt-0.5 block truncate font-mono text-[11px] tabular-nums text-muted-foreground">{label}</span>;
}

function ChatPanel({ inSheet = false }: { inSheet?: boolean }) {
  const meshConnected = useListenStore((s) => s.meshConnected);
  const chat = useListenStore((s) => s.chat);
  const [text, setText] = useState("");
  const messages = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = messages.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [chat.length]);

  if (meshConnected === 0) {
    return (
      <p className="mt-3 px-1 text-xs leading-relaxed text-muted-foreground">
        {inSheet ? "对方加入后即可聊天。" : "文件经系统选择器读取，只在两台设备之间传送。Windows 与 Fedora Silverblue 都可打开同一链接。"}
      </p>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendChat(text);
    setText("");
  };

  return (
    <div className={cn(
      "flex flex-col",
      inSheet ? "min-h-0 flex-1" : "mt-3 h-44 rounded-xl bg-card/60 p-3 shadow-[0_0_0_1px_rgba(255,255,255,0.06)]",
    )}>
      {!inSheet && <p className="pb-2 text-xs font-medium tracking-wide text-muted-foreground">对话</p>}
      <div ref={messages} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain">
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
      </div>
      <form onSubmit={onSubmit} className="mt-2 flex gap-2">
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="写一句"
          aria-label="聊天消息"
          className={inSheet ? "text-base" : "h-9"}
          maxLength={240}
          enterKeyHint="send"
        />
        <Button type="submit" size={inSheet ? "default" : "sm"} variant="secondary" disabled={!text.trim()}>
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
  const inRoom = useListenStore((s) => !!s.roomCode);
  const [chatOpen, setChatOpen] = useState(false);
  const showChat = inRoom && chatOpen;
  const close = () => {
    setChatOpen(false);
    onOpenChange(false);
  };

  return (
    <Drawer.Root open={open} handleOnly onOpenChange={(next) => {
      if (next) onOpenChange(true);
      else close();
    }}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-50 bg-overlay/70" />
        <Drawer.Content
          className="mobile-sheet fixed inset-x-0 bottom-0 z-50 flex h-[80dvh] flex-col rounded-t-xl border border-border bg-card p-4"
          onCloseAutoFocus={(event) => {
            const control = document.getElementById("mobile-playlist-toggle");
            if (!control?.getClientRects().length) return;
            event.preventDefault();
            control.focus({ preventScroll: true });
          }}
        >
          <Drawer.Handle className="mb-2 shrink-0" />
          <div className="flex shrink-0 items-center justify-between">
            <Drawer.Title className="font-serif text-xl">播放列表</Drawer.Title>
            <Drawer.Close asChild>
              <Button variant="ghost" size="icon" aria-label="关闭播放列表">
                <X />
              </Button>
            </Drawer.Close>
          </div>
          <Drawer.Description className="sr-only">选择歌曲，或在房间里聊天。</Drawer.Description>
          {inRoom && (
            <div role="group" aria-label="播放面板" className="mb-2 grid shrink-0 grid-cols-2 gap-1 rounded-lg bg-muted p-1">
              <Button variant={!showChat ? "secondary" : "ghost"} aria-pressed={!showChat} onClick={() => setChatOpen(false)}>
                歌曲
              </Button>
              <Button variant={showChat ? "secondary" : "ghost"} aria-pressed={showChat} onClick={() => setChatOpen(true)}>
                房间聊天
              </Button>
            </div>
          )}
          {showChat ? (
            <ChatPanel inSheet />
          ) : (
            <>
              <PlaybackModes labels />
              <PlaylistPanel openFiles={openFiles} openFolder={openFolder} onTrackSelect={close} />
            </>
          )}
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
          <DialogTitle>
            <span className="lg:hidden">房间与邀请</span>
            <span className="hidden lg:inline">邀请一起听</span>
          </DialogTitle>
          <DialogDescription>
            <span className="lg:hidden">把房间号或邀请链接发给对方，对方用浏览器打开即可加入。</span>
            <span className="hidden lg:inline">把房间号或链接发给对方。请对方用 Safari / Chrome 打开同一发布页，不要打开对话预览。文件只在你们之间传送。</span>
          </DialogDescription>
        </DialogHeader>
        {!roomCode ? (
          <Button onClick={createRoom}>创建房间</Button>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-center font-mono text-3xl tracking-[0.35em]">{code}</p>
            <Button onClick={() => void share()} className="lg:hidden">
              <Share2 />
              分享邀请
            </Button>
            <div className="grid grid-cols-2 gap-2 lg:flex">
              <Button variant="secondary" className="min-w-0 px-2.5 lg:flex-1 lg:px-4" onClick={() => void copy("code")}>
                {copied === "code" ? <Check /> : <Copy />}
                复制房间号
              </Button>
              <Button variant="secondary" className="min-w-0 px-2.5 lg:flex-1 lg:px-4" onClick={() => void copy("link")}>
                {copied === "link" ? <Check /> : <Link2 />}
                复制链接
              </Button>
            </div>
            <Button variant="ghost" className="hidden lg:inline-flex" onClick={() => void share()}>
              <Share2 />
              系统分享
            </Button>
            <div className="flex gap-2">
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                maxLength={24}
                aria-label="我的名字"
                className="text-base lg:text-sm"
              />
              <Button
                variant="secondary"
                onClick={() => {
                  useListenStore.getState().setName(nameDraft);
                  toast("署名已更新");
                }}
              >
                <span className="lg:hidden">保存名字</span>
                <span className="hidden lg:inline">署名</span>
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
  compact,
  open,
  onOpenChange,
  onJoin,
}: {
  compact: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onJoin: (code: string) => void;
}) {
  const localName = useListenStore((s) => s.name);
  const [roomInput, setRoomInput] = useState("");
  const [name, setName] = useState(localName);
  const isNonInviteUrl = compact && roomInput.includes("/") && !/\/r\/[a-z0-9_-]{4,16}/i.test(roomInput);
  const code = isNonInviteUrl ? "" : parseRoomInput(roomInput);
  const nameInput = (
    <Input
      value={name}
      onChange={(e) => setName(e.target.value)}
      placeholder="你的名字"
      aria-label="你的名字"
      className={compact ? "text-base" : undefined}
      maxLength={24}
    />
  );
  useEffect(() => {
    if (open) setName(localName);
  }, [open, localName]);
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
            if (code.length < 4) return;
            useListenStore.getState().setName(name);
            onJoin(code);
            if (compact) setRoomInput("");
            onOpenChange(false);
          }}
        >
          {!compact && nameInput}
          <Input
            value={roomInput}
            onChange={(e) => setRoomInput(compact ? e.target.value : parseRoomInput(e.target.value))}
            placeholder="房间号或链接"
            aria-label="房间号或邀请链接"
            className={compact ? "font-mono text-base" : "font-mono tracking-[0.28em] uppercase"}
            autoFocus={!compact}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            inputMode="text"
          />
          {compact && nameInput}
          <Button type="submit" disabled={code.length < 4}>
            进入
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GestureGate() {
  const needsGesture = useListenStore((s) => s.needsGesture);
  const inRoom = useListenStore((s) => !!s.roomCode);
  if (!needsGesture) return null;
  return (
    <button
      type="button"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-overlay/80"
      onClick={() => engine.unlock()}
    >
      <span className="flex size-16 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Play className="size-7 translate-x-px" />
      </span>
      <span className="font-serif text-2xl">{inRoom ? "点按准备播放" : "点按开始播放"}</span>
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
  return <p className="mt-2 hidden max-w-sm text-center text-xs leading-relaxed text-muted-foreground lg:block">{hint}</p>;
}
