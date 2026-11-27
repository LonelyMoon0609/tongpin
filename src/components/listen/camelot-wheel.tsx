import { toCamelot } from "@/lib/listen/camelot";
import { cn } from "@/lib/utils";

const LABELS = ["12", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11"];

function slicePath(cx: number, cy: number, r0: number, r1: number, i: number, n = 12) {
  const a0 = ((i - 0.5) / n) * Math.PI * 2 - Math.PI / 2;
  const a1 = ((i + 0.5) / n) * Math.PI * 2 - Math.PI / 2;
  const x0 = cx + Math.cos(a0) * r1;
  const y0 = cy + Math.sin(a0) * r1;
  const x1 = cx + Math.cos(a1) * r1;
  const y1 = cy + Math.sin(a1) * r1;
  const x2 = cx + Math.cos(a1) * r0;
  const y2 = cy + Math.sin(a1) * r0;
  const x3 = cx + Math.cos(a0) * r0;
  const y3 = cy + Math.sin(a0) * r0;
  return `M ${x0} ${y0} A ${r1} ${r1} 0 0 1 ${x1} ${y1} L ${x2} ${y2} A ${r0} ${r0} 0 0 0 ${x3} ${y3} Z`;
}

function Ring({
  letter,
  active,
  neighbors,
  r0,
  r1,
}: {
  letter: "A" | "B";
  active: string;
  neighbors: Set<string>;
  r0: number;
  r1: number;
}) {
  const cx = 48;
  const cy = 48;
  return (
    <g>
      {LABELS.map((num, i) => {
        const code = `${num}${letter}`;
        const on = code === active;
        const near = neighbors.has(code);
        return (
          <path
            key={code}
            d={slicePath(cx, cy, r0, r1, i)}
            fill={on ? "rgba(242,241,238,0.88)" : near ? "rgba(242,241,238,0.18)" : "rgba(242,241,238,0.05)"}
            stroke="rgba(242,241,238,0.16)"
            strokeWidth="0.8"
          />
        );
      })}
    </g>
  );
}

export function CamelotWheel({
  keyName,
  scale,
  className,
}: {
  keyName?: string;
  scale?: string;
  className?: string;
}) {
  const info = toCamelot(keyName, scale);
  if (!info) return null;
  const near = new Set(info.neighbors);
  return (
    <div className={cn("flex items-center gap-2.5", className)} title={`Camelot ${info.code} · 可混 ${info.neighbors.join(" / ")}`}>
      <svg viewBox="0 0 96 96" className="size-14 shrink-0" aria-hidden>
        <Ring letter="B" active={info.code} neighbors={near} r0={28} r1={44} />
        <Ring letter="A" active={info.code} neighbors={near} r0={14} r1={28} />
        <circle cx="48" cy="48" r="13" fill="#0a0a0b" stroke="rgba(242,241,238,0.2)" strokeWidth="0.8" />
        <text x="48" y="52" textAnchor="middle" fill="#f2f1ee" fontSize="11" fontFamily="ui-monospace, monospace" fontWeight="600">
          {info.code}
        </text>
      </svg>
    </div>
  );
}
