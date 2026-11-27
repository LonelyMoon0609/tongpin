/** A short generated atmosphere piece so the player is never empty. */
export function makeDemoWav(): Blob {
  const sr = 22050;
  const seconds = 32;
  const n = sr * seconds;
  const samples = new Int16Array(n);
  for (let i = 0; i < n; i += 1) {
    const t = i / sr;
    const fadeIn = Math.min(1, t / 2.4);
    const fadeOut = Math.min(1, (seconds - t) / 3.5);
    const env = fadeIn * fadeOut;
    const a = Math.sin(2 * Math.PI * 110 * t);
    const b = Math.sin(2 * Math.PI * 164.81 * t + 0.2);
    const c = Math.sin(2 * Math.PI * 220.4 * t);
    const d = Math.sin(2 * Math.PI * 329.63 * t * 0.5);
    const trem = 0.85 + 0.15 * Math.sin(2 * Math.PI * 0.12 * t);
    const noise = (Math.random() * 2 - 1) * 0.018;
    const mix = (a * 0.22 + b * 0.16 + c * 0.08 + d * 0.05 + noise) * env * trem;
    samples[i] = Math.max(-1, Math.min(1, mix)) * 0.85 * 32767;
  }
  return encodeWav(samples, sr);
}

function encodeWav(samples: Int16Array, sampleRate: number): Blob {
  const bytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + bytes);
  const view = new DataView(buffer);
  writeStr(view, 0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  writeStr(view, 8, "WAVE");
  writeStr(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(view, 36, "data");
  view.setUint32(40, bytes, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    view.setInt16(offset, samples[i]!, true);
    offset += 2;
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function writeStr(view: DataView, offset: number, str: string) {
  for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
}
