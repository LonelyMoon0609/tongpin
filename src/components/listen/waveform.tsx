import { useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getAnalysis, subscribeAnalysis, type TrackAnalysis } from "@/lib/listen/analysis";
import { engine } from "@/lib/listen/engine";
import { formatTime } from "@/lib/listen/media";
import { beatPhase, getWaveform, requestWaveform, subscribeWaveform, type WaveformPeaks } from "@/lib/listen/waveform";
import { cn } from "@/lib/utils";

type Props = {
  trackId: string | undefined;
  position: number;
  duration: number;
  playing: boolean;
  disabled?: boolean;
  allowZoom: boolean;
  onScrub: (time: number) => void;
  onCancel: () => void;
  onCommit: (time: number) => void;
  className?: string;
};

const ZOOM_LEVELS = [1, 2.5, 5, 8] as const;
const DESKTOP_SCROLLBAR_SPACE = 12;
type ZoomLevel = (typeof ZOOM_LEVELS)[number];

export function Waveform({ trackId, position, duration, playing, disabled, allowZoom, onScrub, onCancel, onCommit, className }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const [wave, setWave] = useState<WaveformPeaks | undefined>(() => getWaveform(trackId));
  const [analysis, setAnalysis] = useState<TrackAnalysis | undefined>(() => getAnalysis(trackId));
  const [zoomChoice, setZoom] = useState<ZoomLevel>(1);
  const zoom = allowZoom ? zoomChoice : 1;
  const dragRef = useRef<number | null>(null);
  const userScrolledAtRef = useRef(0);
  const posRef = useRef(position);
  posRef.current = position;
  const drawRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (dragRef.current === null) return;
    dragRef.current = null;
    onCancel();
  }, [trackId, disabled, onCancel, zoom]);

  useEffect(() => {
    setWave(getWaveform(trackId));
    setAnalysis(getAnalysis(trackId));
    if (trackId) requestWaveform(trackId);
    const a = subscribeWaveform(() => setWave(getWaveform(trackId)));
    const b = subscribeAnalysis(() => setAnalysis(getAnalysis(trackId)));
    return () => {
      a();
      b();
    };
  }, [trackId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const viewport = scrollContainerRef.current;
    if (!canvas || !viewport) return;
    let frame = 0;
    let viewportWidth = 0;
    let canvasHeight = 0;

    const draw = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssH = canvasHeight;
      const cssW = Math.round(viewportWidth * zoom);
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);

      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);

      const dur = duration > 0 ? duration : wave?.duration || 0;
      const live = dragRef.current !== null || (!allowZoom && !playing)
        ? posRef.current
        : engine.element?.currentTime ?? posRef.current;
      const mid = h / 2;
      const played = dur > 0 ? Math.min(1, Math.max(0, live / dur)) : 0;
      const playedX = played * w;

      // Fine DAW-style beat and measure grid
      const bpm = analysis?.bpm && analysis.bpm > 40 ? analysis.bpm : 0;
      if (bpm && dur > 0) {
        const period = 60 / bpm;
        const phase = beatPhase(analysis?.ticks, analysis?.windowStart ?? 0, bpm);
        ctx.lineWidth = Math.max(1, dpr * 0.7);
        for (let t = phase, i = 0; t < dur; t += period, i += 1) {
          const x = (t / dur) * w;
          const bar = i % 4 === 0;
          ctx.strokeStyle = bar ? "rgba(242,241,238,0.22)" : "rgba(242,241,238,0.06)";
          ctx.beginPath();
          ctx.moveTo(x, bar ? 0 : h * 0.18);
          ctx.lineTo(x, bar ? h : h * 0.82);
          ctx.stroke();
        }
      }

      const mins = wave?.status === "done" ? wave.mins : null;
      const maxs = wave?.status === "done" ? wave.maxs : null;
      const buckets = mins?.length ?? 0;

      if (buckets > 0 && mins && maxs) {
        if (w >= buckets) {
          // High-resolution detailed transient bars when zoomed in
          const stepX = w / buckets;
          const barW = Math.max(dpr * 0.9, stepX * 0.88);
          for (let i = 0; i < buckets; i += 1) {
            const x = i * stepX;
            const lo = Math.abs(mins[i] ?? 0);
            const hi = Math.abs(maxs[i] ?? 0);
            const amp = Math.max(lo, hi, 0.02);
            const bh = amp * (h * 0.43);
            ctx.fillStyle = x + barW <= playedX ? "rgba(242,241,238,0.95)" : "rgba(242,241,238,0.30)";
            ctx.fillRect(x, mid - bh, barW, bh * 2);
          }
        } else {
          // Pixel-accurate peak column aggregation: zero blocky pillars, razor-sharp envelope
          const step = buckets / w;
          for (let px = 0; px < w; px += 1) {
            const b0 = Math.floor(px * step);
            const b1 = Math.min(buckets, Math.max(b0 + 1, Math.floor((px + 1) * step)));
            let lo = 0;
            let hi = 0;
            for (let b = b0; b < b1; b += 1) {
              const vLo = Math.abs(mins[b] ?? 0);
              const vHi = Math.abs(maxs[b] ?? 0);
              if (vLo > lo) lo = vLo;
              if (vHi > hi) hi = vHi;
            }
            const amp = Math.max(lo, hi, 0.02);
            const bh = amp * (h * 0.43);
            ctx.fillStyle = px <= playedX ? "rgba(242,241,238,0.95)" : "rgba(242,241,238,0.30)";
            ctx.fillRect(px, mid - bh, 1, bh * 2);
          }
        }
      } else {
        // Base centerline
        ctx.strokeStyle = "rgba(242,241,238,0.16)";
        ctx.lineWidth = dpr;
        ctx.beginPath();
        ctx.moveTo(0, mid);
        ctx.lineTo(w, mid);
        ctx.stroke();
        if (wave?.status === "running" || wave?.status === "queued") {
          const pulse = 0.35 + 0.2 * Math.sin(performance.now() / 280);
          ctx.fillStyle = `rgba(242,241,238,${pulse * 0.25})`;
          ctx.fillRect(0, mid - 2 * dpr, w * 0.28, 4 * dpr);
        }
      }

      // Playhead cursor line
      if (dur > 0) {
        ctx.fillStyle = "rgba(242,241,238,0.98)";
        ctx.fillRect(playedX, 0, Math.max(dpr, dpr * 1.3), h);
      }
    };

    const measure = () => {
      viewportWidth = Math.max(1, viewport.clientWidth);
      // Keep the painted waveform clear of both classic and overlay scrollbars.
      const height = allowZoom
        ? Math.min(viewport.clientHeight, viewport.offsetHeight - DESKTOP_SCROLLBAR_SPACE)
        : viewport.clientHeight;
      canvasHeight = Math.max(1, height);
      draw();
    };

    drawRef.current = draw;
    measure();
    const isLoadingWave = wave?.status === "running" || wave?.status === "queued";
    const shouldAnimate = playing || isLoadingWave;

    if (shouldAnimate) {
      const loop = () => {
        draw();
        frame = requestAnimationFrame(loop);
      };
      frame = requestAnimationFrame(loop);
    }

    const ro = new ResizeObserver(measure);
    ro.observe(viewport);
    return () => {
      drawRef.current = null;
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [wave, analysis, duration, playing, zoom, allowZoom]);

  useEffect(() => {
    if (!playing) {
      drawRef.current?.();
    }
  }, [position, playing]);

  // Smooth playhead tracking in zoomed mode
  useEffect(() => {
    if (!playing || zoom <= 1 || dragRef.current !== null) return;
    const container = scrollContainerRef.current;
    if (!container || duration <= 0) return;

    if (Date.now() - userScrolledAtRef.current < 2500) return;

    const progress = Math.min(1, Math.max(0, position / duration));
    const totalW = container.scrollWidth;
    const viewportW = container.clientWidth;
    const playheadX = progress * totalW;
    const targetScroll = playheadX - viewportW / 2;

    container.scrollTo({
      left: Math.max(0, targetScroll),
      behavior: "smooth",
    });
  }, [position, duration, playing, zoom]);

  const cycleZoom = () => {
    const idx = ZOOM_LEVELS.indexOf(zoom);
    const next = ZOOM_LEVELS[(idx + 1) % ZOOM_LEVELS.length]!;
    setZoom(next);
    userScrolledAtRef.current = 0;
    setTimeout(() => {
      const container = scrollContainerRef.current;
      if (container && next > 1 && duration > 0) {
        const progress = Math.min(1, Math.max(0, posRef.current / duration));
        container.scrollLeft = progress * container.scrollWidth - container.clientWidth / 2;
      }
    }, 20);
  };

  const timeAt = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return 0;
    const rect = canvas.getBoundingClientRect();
    const t = (clientX - rect.left) / Math.max(1, rect.width);
    return Math.min(duration, Math.max(0, t * duration));
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (zoom <= 1) return;
    const container = scrollContainerRef.current;
    if (!container) return;
    userScrolledAtRef.current = Date.now();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    container.scrollLeft += delta * 0.9;
  };

  const previewAt = (clientX: number) => {
    const time = timeAt(clientX);
    posRef.current = time;
    onScrub(time);
    drawRef.current?.();
  };

  const cancel = (pointerId: number) => {
    if (dragRef.current !== pointerId) return;
    dragRef.current = null;
    onCancel();
  };

  const progress = Math.min(duration, Math.max(0, position));

  return (
    <div className={cn("flex h-11 min-w-0 flex-1 gap-2 sm:gap-3 lg:h-14", className)}>
      <div
        ref={scrollContainerRef}
        onWheel={handleWheel}
        onScroll={() => {
          if (zoom > 1 && dragRef.current === null) {
            userScrolledAtRef.current = Date.now();
          }
        }}
        className={cn(
          "relative h-full min-w-0 flex-1 cursor-pointer touch-pan-y select-none max-lg:focus-visible:outline-2 max-lg:focus-visible:outline-ring lg:touch-none",
          zoom > 1 ? "waveform-scroll overflow-x-auto overflow-y-hidden" : "overflow-hidden",
          disabled && "pointer-events-none opacity-50",
        )}
        onPointerDown={(e) => {
          if (disabled || duration <= 0 || (!allowZoom && (!e.isPrimary || e.button !== 0))) return;
          if (e.target !== canvasRef.current) return;
          dragRef.current = e.pointerId;
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          previewAt(e.clientX);
        }}
        onPointerMove={(e) => {
          if (dragRef.current === e.pointerId) previewAt(e.clientX);
        }}
        onPointerUp={(e) => {
          if (dragRef.current !== e.pointerId) return;
          dragRef.current = null;
          onCommit(timeAt(e.clientX));
        }}
        onPointerCancel={(e) => cancel(e.pointerId)}
        onLostPointerCapture={(e) => cancel(e.pointerId)}
        onKeyDown={(e) => {
          if (allowZoom || disabled || duration <= 0) return;
          let next: number;
          switch (e.key) {
            case "ArrowLeft":
            case "ArrowDown":
              next = progress - 5;
              break;
            case "ArrowRight":
            case "ArrowUp":
              next = progress + 5;
              break;
            case "Home":
              next = 0;
              break;
            case "End":
              next = duration;
              break;
            default:
              return;
          }
          e.preventDefault();
          onCommit(Math.min(duration, Math.max(0, next)));
        }}
        role="slider"
        tabIndex={allowZoom || disabled ? undefined : 0}
        aria-disabled={disabled}
        aria-label="频谱波形进度条"
        aria-valuemin={0}
        aria-valuemax={duration || 0}
        aria-valuenow={progress}
        aria-valuetext={formatTime(progress)}
      >
        <canvas ref={canvasRef} className="block h-full" />
      </div>

      <div className="flex w-10 shrink-0 flex-col justify-center lg:justify-start lg:pt-3.5">
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
          {formatTime(duration)}
        </span>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={cycleZoom}
          disabled={disabled || !allowZoom}
          aria-label={zoom > 1 ? `频谱已放大 ${zoom}×，点击切换` : "放大频谱波形图"}
          title={zoom > 1 ? `当前放大 ${zoom}×（滚轮水平平移，点击切换）` : "放大频谱波形（支持横向滚动与对拍审听）"}
          className={cn(
            "mt-0.5 hidden h-6 w-fit gap-1 self-start rounded-full px-1.5 font-mono text-[10px] tracking-tight lg:inline-flex",
            zoom > 1 ? "bg-accent/80 font-semibold text-foreground" : "bg-card text-muted-foreground",
          )}
        >
          {zoom > 1 ? <ZoomOut className="size-3" /> : <ZoomIn className="size-3" />}
          <span>{zoom}×</span>
        </Button>
      </div>
    </div>
  );
}
