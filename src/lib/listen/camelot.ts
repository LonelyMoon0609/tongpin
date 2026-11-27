/** Camelot Wheel: 1–12 + A (minor) / B (major). Numbers follow the circle of fifths. */

const MAJOR: Record<string, number> = {
  B: 1,
  "F#": 2,
  Gb: 2,
  "C#": 3,
  Db: 3,
  Ab: 4,
  "G#": 4,
  Eb: 5,
  "D#": 5,
  Bb: 6,
  "A#": 6,
  F: 7,
  C: 8,
  G: 9,
  D: 10,
  A: 11,
  E: 12,
};

const MINOR: Record<string, number> = {
  Ab: 1,
  "G#": 1,
  Eb: 2,
  "D#": 2,
  Bb: 3,
  "A#": 3,
  F: 4,
  C: 5,
  G: 6,
  D: 7,
  A: 8,
  E: 9,
  B: 10,
  "F#": 11,
  Gb: 11,
  "C#": 12,
  Db: 12,
};

export type Camelot = {
  code: string;
  number: number;
  letter: "A" | "B";
  neighbors: string[];
};

function canonical(key: string) {
  const raw = key.replace(/♯/g, "#").replace(/♭/g, "b").replace(/\s+/g, "").trim();
  if (!raw) return raw;
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function toCamelot(key: string | undefined, scale: string | undefined): Camelot | null {
  if (!key) return null;
  const k = canonical(key);
  const minor = scale === "minor" || scale === "小调";
  const number = minor ? MINOR[k] : MAJOR[k];
  if (!number) return null;
  const letter: "A" | "B" = minor ? "A" : "B";
  const code = `${number}${letter}`;
  const prev = `${number === 1 ? 12 : number - 1}${letter}`;
  const next = `${number === 12 ? 1 : number + 1}${letter}`;
  const relative = `${number}${letter === "A" ? "B" : "A"}`;
  return { code, number, letter, neighbors: [prev, next, relative] };
}

export function formatCamelot(key: string | undefined, scale: string | undefined) {
  return toCamelot(key, scale)?.code ?? "";
}
