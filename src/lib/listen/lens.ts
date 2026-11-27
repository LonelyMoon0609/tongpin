const DEFAULT_SCENE = "linear-gradient(180deg, #0a0a0b 0%, #101014 100%)";

let mapUrl = "";
let sharedSampleCanvas: HTMLCanvasElement | null = null;
let sharedSampleCtx: CanvasRenderingContext2D | null = null;

function getSampleCtx(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  if (!sharedSampleCanvas) {
    sharedSampleCanvas = document.createElement("canvas");
    sharedSampleCanvas.width = 24;
    sharedSampleCanvas.height = 24;
    sharedSampleCtx = sharedSampleCanvas.getContext("2d", { willReadFrequently: true });
  }
  return sharedSampleCtx;
}

export function lensMapUrl(): string {
  if (mapUrl || typeof document === "undefined") return mapUrl;
  const size = 160;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(size, size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x - cx) / cx;
      const dy = (y - cy) / cy;
      const d = Math.min(1, Math.hypot(dx, dy));
      const nx = d > 0.0001 ? dx / d : 0;
      const ny = d > 0.0001 ? dy / d : 0;
      const rim = d < 0.42 ? 0 : ((d - 0.42) / 0.58) ** 1.35;
      const mag = rim * 92;
      const i = (y * size + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, 128 + nx * mag));
      img.data[i + 1] = Math.max(0, Math.min(255, 128 + ny * mag));
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  mapUrl = canvas.toDataURL("image/png");
  return mapUrl;
}

export function applySceneBackground(src: string | null) {
  if (typeof document === "undefined") return;
  document.documentElement.style.setProperty("--scene-bg", src ? `url("${src}")` : DEFAULT_SCENE);
  document.documentElement.classList.toggle("has-wallpaper", Boolean(src));
}

export function sampleSceneLuma(): number {
  if (typeof document === "undefined") return 0.07;
  const img = document.querySelector<HTMLImageElement>(".wallpaper-layer img");
  if (!img?.naturalWidth) return 0.07;
  try {
    const ctx = getSampleCtx();
    if (!ctx) return 0.07;
    ctx.drawImage(img, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
    }
    return sum / n;
  } catch {
    return 0.07;
  }
}

export function sampleRegionLuma(el: HTMLElement): number {
  if (typeof document === "undefined") return 0.07;
  const img = document.querySelector<HTMLImageElement>(".wallpaper-layer img");
  if (!img?.naturalWidth) return 0.07;
  const layer = img.parentElement?.getBoundingClientRect();
  if (!layer) return 0.07;
  try {
    const box = el.getBoundingClientRect();
    const scale = Math.max(layer.width / img.naturalWidth, layer.height / img.naturalHeight);
    const sx = (box.left - (layer.left + (layer.width - img.naturalWidth * scale) / 2)) / scale;
    const sy = (box.top - (layer.top + (layer.height - img.naturalHeight * scale) / 2)) / scale;
    const sw = Math.max(1, box.width / scale);
    const sh = Math.max(1, box.height / scale);
    const ctx = getSampleCtx();
    if (!ctx) return 0.07;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 24, 24);
    const data = ctx.getImageData(0, 0, 24, 24).data;
    let sum = 0;
    const n = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      sum += (0.2126 * data[i]! + 0.7152 * data[i + 1]! + 0.0722 * data[i + 2]!) / 255;
    }
    return sum / n;
  } catch {
    return 0.07;
  }
}
