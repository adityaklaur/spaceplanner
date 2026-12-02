import { useMemo, useRef, useState } from "react";
import { formatDuration, formatKm } from "../astro";
import { clock, setClock, useClockTick } from "../clock";
import type { Pair } from "../types";

const W = 340;
const H = 150;
const PAD = { l: 44, r: 10, t: 10, b: 22 };

/** Log-scale separation vs time for one pair, with threshold band and TCA. */
export default function RangeChart({ pair, times, threshold }: { pair: Pair; times: number[]; threshold: number }) {
  const t = useClockTick();
  const svg = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const range = pair.range_km;

  const geom = useMemo(() => {
    if (!range) return null;
    const vals = range.filter((v): v is number => v != null && v > 0);
    const lo = Math.max(0.01, Math.min(pair.miss_distance_km, ...vals, threshold) * 0.6);
    const hi = Math.max(...vals, threshold) * 1.3;
    const lmin = Math.log10(lo);
    const lmax = Math.log10(hi);
    const T = times[times.length - 1] || 1;
    const x = (s: number) => PAD.l + (s / T) * (W - PAD.l - PAD.r);
    const y = (km: number) => PAD.t + (1 - (Math.log10(Math.max(km, lo)) - lmin) / (lmax - lmin)) * (H - PAD.t - PAD.b);
    let d = "";
    range.forEach((v, i) => {
      if (v == null) return;
      d += `${d ? "L" : "M"}${x(times[i]).toFixed(1)},${y(v).toFixed(1)}`;
    });
    const area = `${d}L${x(T)},${H - PAD.b}L${x(0)},${H - PAD.b}Z`;
    const ticks: number[] = [];
    for (let e = Math.ceil(lmin); e <= Math.floor(lmax); e++) ticks.push(10 ** e);
    return { x, y, d, area, ticks, T };
  }, [range, times, threshold, pair.miss_distance_km]);

  if (!range || !geom) {
    return <div className="chart-empty">Range history is only kept for the closest pairs.</div>;
  }
  const { x, y, d, area, ticks, T } = geom;

  const toTime = (clientX: number) => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((clientX - r.left) / r.width) * W;
    return Math.max(0, Math.min(T, ((px - PAD.l) / (W - PAD.l - PAD.r)) * T));
  };
  const hoverIdx = hover == null ? null : Math.round((hover / T) * (times.length - 1));
  const hoverVal = hoverIdx == null ? null : range[hoverIdx];
  const col = pair.flagged ? "#ff4d6d" : pair.co_located ? "#7dff9b" : "#5ee6ff";

  return (
    <div className="range-chart">
      <svg
        ref={svg}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Separation between ${pair.sat1} and ${pair.sat2} over the screening window`}
        onPointerMove={(e) => setHover(toTime(e.clientX))}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => setClock({ t: toTime(e.clientX) })}
      >
        <defs>
          <linearGradient id="rg-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor={col} stopOpacity="0.28" />
            <stop offset="1" stopColor={col} stopOpacity="0" />
          </linearGradient>
        </defs>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} className="grid" />
            <text x={PAD.l - 6} y={y(v) + 3} className="axis" textAnchor="end">
              {v >= 1000 ? `${v / 1000}k` : v}
            </text>
          </g>
        ))}
        <rect
          x={PAD.l}
          y={y(threshold)}
          width={W - PAD.l - PAD.r}
          height={Math.max(0, H - PAD.b - y(threshold))}
          className="threshold-band"
        />
        <line x1={PAD.l} x2={W - PAD.r} y1={y(threshold)} y2={y(threshold)} className="threshold-line" />
        <path d={area} fill="url(#rg-fill)" />
        <path d={d} fill="none" stroke={col} strokeWidth="1.6" />
        <line x1={x(pair.time_to_closest_s)} x2={x(pair.time_to_closest_s)} y1={PAD.t} y2={H - PAD.b} className="tca-line" />
        <circle cx={x(pair.time_to_closest_s)} cy={y(pair.miss_distance_km)} r="3.5" fill={col} />
        <line x1={x(t)} x2={x(t)} y1={PAD.t} y2={H - PAD.b} className="now-line" />
        {hover != null && hoverVal != null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} className="hover-line" />
            <circle cx={x(hover)} cy={y(hoverVal)} r="3" fill="#fff" />
          </g>
        )}
        <text x={PAD.l} y={H - 6} className="axis">T+0</text>
        <text x={W - PAD.r} y={H - 6} className="axis" textAnchor="end">T+{formatDuration(T)}</text>
      </svg>
      <div className="chart-readout">
        {hover != null && hoverVal != null ? (
          <>T+{formatDuration(hover)} · <b>{formatKm(hoverVal)}</b></>
        ) : (
          <>Now T+{formatDuration(clock.t)} · click the chart to seek</>
        )}
        <span className="legend"><i className="sw-threshold" /> {threshold} km threshold</span>
      </div>
    </div>
  );
}
