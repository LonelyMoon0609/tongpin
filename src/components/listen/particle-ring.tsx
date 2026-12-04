import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { engine } from "@/lib/listen/engine";
import { sampleRegionLuma } from "@/lib/listen/lens";
import { mediaSpectrum, useMediaMonitor } from "@/lib/listen/media-monitor";
import { levelsFromSpectrum, mergeLevels, micEnabled, micLevels, micSpectrum, onMicChange } from "@/lib/listen/mic";
import { useListenStore } from "@/lib/listen/store";
import { cn } from "@/lib/utils";

type Orbit = {
  a: number;
  av: number;
  r: number;
  s: number;
  spark: number;
  tier: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
};

type Spray = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  s: number;
  alive: boolean;
};

type Pulse = { r: number; life: number; w: number };

const TAU = Math.PI * 2;

// Fine, delicate starfield particles (720 micro-particles in tiered concentric orbits)
function makeOrbit(count: number): Orbit[] {
  return Array.from({ length: count }, (_, i) => {
    const tier = Math.random();
    const baseR =
      tier < 0.25
        ? 0.76 + Math.random() * 0.16
        : tier < 0.8
          ? 0.92 + Math.random() * 0.16
          : 1.08 + Math.random() * 0.17;
    return {
      a: (i / count) * TAU + Math.random() * 0.04,
      av: (0.0009 + Math.random() * 0.0018) * (Math.random() < 0.5 ? 1 : -1),
      r: baseR,
      s: 0.35 + Math.random() * 0.75, // delicate 0.4px–1.1px grain
      spark: 0.2 + Math.random() * 0.8,
      tier,
      ox: 0,
      oy: 0,
      vx: 0,
      vy: 0,
    };
  });
}

// 1600 micro-sparks for full-screen low-frequency diffusion
function makeSpray(count: number): Spray[] {
  return Array.from({ length: count }, () => ({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    life: 0,
    s: 0.3 + Math.random() * 0.7,
    alive: false,
  }));
}

function louderSpec(
  a: Uint8Array<ArrayBuffer> | null,
  b: Uint8Array<ArrayBuffer> | null,
): Uint8Array<ArrayBuffer> | null {
  if (!a) return b;
  if (!b) return a;
  let sa = 0;
  let sb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    sa += a[i] ?? 0;
    sb += b[i] ?? 0;
  }
  return sa >= sb ? a : b;
}

export function ParticleRing({
  playing,
  className,
}: {
  seed: number;
  playing: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const scale = useListenStore((s) => s.visualizerScale);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const wakeRef = useRef<(() => void) | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  }, [playing, scale]);

  useEffect(() => {
    if (!mounted) return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const orbit = makeOrbit(reduce ? 120 : 720);
    const spray = makeSpray(reduce ? 200 : 1600);
    const pulses: Pulse[] = [];
    const mouse = { x: 0, y: 0, on: false };
    let raf = 0;
    let idleFrames = 0;
    let w = 0;
    let h = 0;
    let luma = sampleRegionLuma(wrap);
    let tunnelT = 0;
    let rot = 0;
    let lastBass = 0;

    let originX = 0;
    let originY = 0;
    let core = 220;
    let activeTrackingUntil = 0;

    const syncOrigin = () => {
      const box = wrap.getBoundingClientRect();
      originX = box.left + box.width / 2;
      originY = box.top + box.height / 2;
      core = Math.min(box.width, box.height);
    };

    const startActiveTracking = (durationMs = 450) => {
      activeTrackingUntil = Date.now() + durationMs;
      wake();
    };

    const refreshLuma = () => {
      syncOrigin();
      luma = sampleRegionLuma(wrap);
      wake();
    };

    const resize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      syncOrigin();
      wake();
    };

    const emit = (ox: number, oy: number, count: number, speed: number, dir?: number, spread = TAU) => {
      const base = dir ?? Math.random() * TAU;
      let n = 0;
      for (const p of spray) {
        if (p.alive) continue;
        const a = base + (Math.random() - 0.5) * spread;
        const sp = speed * (0.3 + Math.random() * 1.8);
        p.x = ox + (Math.random() - 0.5) * 8;
        p.y = oy + (Math.random() - 0.5) * 8;
        p.vx = Math.cos(a) * sp;
        p.vy = Math.sin(a) * sp;
        p.life = 0.8 + Math.random() * 0.55;
        p.s = 0.35 + Math.random() * 0.75;
        p.alive = true;
        n += 1;
        if (n >= count) break;
      }
    };

    const tick = () => {
      raf = 0;

      // 100% synchronized motion: sample getBoundingClientRect directly during layout transitions with zero lerp lag
      if (Date.now() < activeTrackingUntil) {
        const box = wrap.getBoundingClientRect();
        originX = box.left + box.width / 2;
        originY = box.top + box.height / 2;
        core = Math.min(box.width, box.height);
      }

      const cx = originX;
      const cy = originY;
      const userScale = Math.min(1.4, Math.max(0.4, scaleRef.current || 0.85));
      const scaledCore = core * userScale;

      const captured = mediaSpectrum();
      const levels = mergeLevels(mergeLevels(engine.getLevels(), micLevels()), levelsFromSpectrum(captured));
      const { bass, mid, high } = levels;
      const spec = louderSpec(louderSpec(engine.getSpectrum(), micSpectrum()), captured);
      const live = playingRef.current || micEnabled() || useMediaMonitor.getState().scope !== null;
      const lightBg = luma > 0.48;
      const ink = lightBg ? "0,0,0" : "255,255,255";
      const glow = lightBg ? "20,80,90" : "80,210,255";

      const inner = scaledCore * 0.11;
      const outer = scaledCore * 0.48;
      const drive = live || bass + mid + high > 0.04 ? 1 : 0.22;
      const reach = Math.hypot(w, h);

      if (!reduce && (live || idleFrames < 30)) {
        tunnelT += 0.0032 * (0.35 + bass * 2.4) * drive;
        rot += 0.0007 + mid * 0.006;
      }

      ctx.clearRect(0, 0, w, h);

      // Central Spokes
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.strokeStyle = `rgba(${ink},0.15)`;
      ctx.lineWidth = 0.9;
      const spokes = 48;
      for (let i = 0; i < spokes; i += 1) {
        const a = (i / spokes) * TAU;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
        ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
        ctx.stroke();
      }
      ctx.restore();

      // Tunnel concentric rings
      const rings = 14;
      for (let i = 0; i < rings; i += 1) {
        const z = (i / rings + tunnelT) % 1;
        const persp = 0.06 + z * z * 0.94;
        const r = inner + persp * (outer - inner);
        const alpha = (1 - z) * (0.2 + bass * 0.42);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.strokeStyle = `rgba(${ink},${alpha})`;
        ctx.lineWidth = 0.9 + (1 - z) * (0.8 + bass * 2.0);
        ctx.stroke();
      }

      // Low-frequency full-screen pulse shockwaves (radiate all the way to screen borders)
      if (!reduce && bass > 0.36 && bass > lastBass + 0.04) {
        pulses.push({ r: inner * (0.9 + bass * 0.4), life: 1, w: 4 + bass * 14 });
        if (pulses.length > 7) pulses.shift();
        emit(cx, cy, Math.floor(45 + bass * 120), 4.2 + bass * 11, undefined, TAU);
      }
      lastBass = bass;

      for (let i = pulses.length - 1; i >= 0; i -= 1) {
        const p = pulses[i]!;
        p.r += (3.2 + bass * 7.5) * drive;
        p.life -= 0.009;
        if (p.life <= 0 || p.r > reach) {
          pulses.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(cx, cy, p.r, 0, TAU);
        ctx.strokeStyle = `rgba(${glow},${p.life * 0.38})`;
        ctx.lineWidth = p.w * p.life;
        ctx.stroke();
      }

      // Outer spectrum frequency ticks
      const bins = spec ? Math.min(96, spec.length) : 0;
      if (bins > 0 && spec) {
        ctx.lineCap = "round";
        for (let i = 0; i < bins; i += 1) {
          const v = (spec[i] ?? 0) / 255;
          if (v < 0.02) continue;
          const a = (i / bins) * TAU - Math.PI / 2 + rot * 1.4;
          const r0 = outer * 0.98;
          const r1 = r0 + v * v * (scaledCore * 0.38);
          ctx.strokeStyle = `rgba(${ink},${0.18 + v * 0.65})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
      }

      // Fine, delicate stardust orbit particles
      ctx.fillStyle = `rgb(${ink})`;
      let anyDisplacement = false;
      for (let i = 0; i < orbit.length; i += 1) {
        const p = orbit[i]!;
        const bin = spec ? (spec[i % 64] ?? 0) / 255 : 0;
        const e = Math.max(bin, bass * 0.75);
        p.a += p.av * (0.6 + mid * 2.6) * drive;
        const rad = outer * p.r + e * (scaledCore * 0.22) * p.spark;
        const bx = cx + Math.cos(p.a) * rad;
        const by = cy + Math.sin(p.a) * rad;
        if (mouse.on && !reduce) {
          const dx = bx + p.ox - mouse.x;
          const dy = by + p.oy - mouse.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 9600 && d2 > 1) {
            const d = Math.sqrt(d2);
            const f = ((98 - d) / 98) * 1.2;
            p.vx += (dx / d) * f;
            p.vy += (dy / d) * f;
          }
        }
        p.vx = (p.vx - p.ox * 0.05) * 0.88;
        p.vy = (p.vy - p.oy * 0.05) * 0.88;
        p.ox += p.vx;
        p.oy += p.vy;
        if (Math.abs(p.ox) > 0.15 || Math.abs(p.oy) > 0.15) anyDisplacement = true;
        const x = bx + p.ox;
        const y = by + p.oy;
        const size = p.s * (0.75 + e * 1.1);

        // Delicate micro-alpha star dust
        const alpha = Math.min(0.9, 0.22 + p.spark * 0.45 + e * 0.45);
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, size, 0, TAU);
        ctx.fill();

        // High bass subtle emission
        if (!reduce && live && e > 0.26 && Math.random() < e * 0.35) {
          const tangent = p.a + Math.PI / 2;
          const outward = p.a;
          const mix = Math.random() < 0.65 ? outward : tangent;
          emit(x, y, 1 + Math.floor(e * 3), 1.6 + e * 6, mix, 0.9);
        }
      }

      // Full-screen diffusing spray micro-particles (disperse naturally to screen bounds)
      const pad = 40;
      let anyAliveSpray = false;
      for (const p of spray) {
        if (!p.alive) continue;
        anyAliveSpray = true;
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= 0.99;
        p.vy *= 0.99;
        p.life -= 0.005 + (1 - high) * 0.003;
        if (p.life <= 0 || p.x < -pad || p.y < -pad || p.x > w + pad || p.y > h + pad) {
          p.alive = false;
          continue;
        }
        ctx.globalAlpha = Math.min(1, p.life * 0.95);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.s, 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const inActiveWindow = Date.now() < activeTrackingUntil;
      const active =
        live ||
        inActiveWindow ||
        bass + mid + high > 0.02 ||
        pulses.length > 0 ||
        anyAliveSpray ||
        anyDisplacement;

      if (active) {
        idleFrames = 0;
        raf = window.requestAnimationFrame(tick);
      } else {
        idleFrames += 1;
        if (idleFrames < 35) {
          raf = window.requestAnimationFrame(tick);
        }
      }
    };

    function wake() {
      idleFrames = 0;
      if (!raf) {
        raf = window.requestAnimationFrame(tick);
      }
    }

    wakeRef.current = wake;

    const onMove = (e: PointerEvent) => {
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.on = true;
      wake();
    };
    const onLeave = () => {
      mouse.on = false;
    };
    const onTransition = () => {
      startActiveTracking(450);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerleave", onLeave);
    window.addEventListener("tongpin-wallpaper", refreshLuma);
    window.addEventListener("tongpin-layout-transition", onTransition);
    window.addEventListener("transitionrun", onTransition);
    window.addEventListener("transitionstart", onTransition);
    window.addEventListener("resize", resize);
    const unsubMic = onMicChange(wake);
    const unsubMedia = useMediaMonitor.subscribe((state, prev) => {
      if (state.scope !== prev.scope) wake();
    });
    const ro = new ResizeObserver(() => {
      startActiveTracking(350);
    });
    ro.observe(wrap);
    resize();
    const lumaTimer = window.setInterval(refreshLuma, 8000);

    return () => {
      wakeRef.current = null;
      if (raf) window.cancelAnimationFrame(raf);
      window.clearInterval(lumaTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("tongpin-wallpaper", refreshLuma);
      window.removeEventListener("tongpin-layout-transition", onTransition);
      window.removeEventListener("transitionrun", onTransition);
      window.removeEventListener("transitionstart", onTransition);
      window.removeEventListener("resize", resize);
      unsubMic();
      unsubMedia();
      ro.disconnect();
    };
  }, [mounted]);

  return (
    <>
      <div ref={wrapRef} className={cn("relative aspect-square w-full", className)} aria-hidden />
      {mounted
        ? createPortal(
            <canvas
              ref={canvasRef}
              className="pointer-events-none fixed inset-0 z-[8] h-dvh w-dvw"
              aria-hidden
            />,
            document.body,
          )
        : null}
    </>
  );
}
