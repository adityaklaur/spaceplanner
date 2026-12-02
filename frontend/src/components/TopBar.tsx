import { useEffect, useState } from "react";
import type { Meta, Query, Scenario } from "../types";

export default function TopBar({
  meta,
  query,
  scenario,
  loading,
  view,
  onView,
  onQuery,
  onCustom,
}: {
  meta: Meta | null;
  query: Query;
  scenario: Scenario | null;
  loading: boolean;
  view: "globe" | "map";
  onView: (v: "globe" | "map") => void;
  onQuery: (q: Partial<Query>) => void;
  onCustom: () => void;
}) {
  // Local slider state so dragging does not refetch on every pixel.
  const [threshold, setThreshold] = useState(query.threshold);
  const [count, setCount] = useState(query.satellites);
  useEffect(() => setThreshold(query.threshold), [query.threshold]);
  useEffect(() => setCount(query.satellites), [query.satellites]);

  const limits = meta?.limits;
  const status = scenario?.summary.status;

  return (
    <header className="topbar glass">
      <div className="brand">
        <svg className="brand-mark" viewBox="0 0 40 40" aria-hidden>
          <defs>
            <linearGradient id="bm" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#5ee6ff" />
              <stop offset="1" stopColor="#a78bff" />
            </linearGradient>
          </defs>
          <circle cx="20" cy="20" r="7.5" fill="url(#bm)" />
          <ellipse cx="20" cy="20" rx="17" ry="7" fill="none" stroke="url(#bm)" strokeWidth="1.6" transform="rotate(-28 20 20)" />
          <circle cx="34.5" cy="13" r="2.4" fill="#fff" />
        </svg>
        <div>
          <div className="brand-name">SpacePlanner</div>
          <div className="brand-sub">Conjunction screening console</div>
        </div>
      </div>

      <div className="controls">
        <label className="field">
          <span>Catalog</span>
          <select
            value={query.tleText ? "__custom" : query.group}
            onChange={(e) => (e.target.value === "__custom" ? onCustom() : onQuery({ group: e.target.value, tleText: undefined }))}
          >
            {meta?.groups.map((g) => (
              <option key={g.id} value={g.id}>{g.label}</option>
            ))}
            <option value="offline">Offline sample</option>
            <option value="__custom">{query.tleText ? "Custom TLEs" : "Paste TLEs…"}</option>
          </select>
        </label>

        <label className="field">
          <span>Objects <b className="mono">{count}</b></span>
          <input
            type="range"
            min={limits?.satellites.min ?? 2}
            max={limits?.satellites.max ?? 24}
            value={count}
            disabled={!!query.tleText}
            onChange={(e) => setCount(Number(e.target.value))}
            onPointerUp={() => count !== query.satellites && onQuery({ satellites: count })}
            onKeyUp={() => count !== query.satellites && onQuery({ satellites: count })}
          />
        </label>

        <label className="field">
          <span>Window</span>
          <select value={query.hours} onChange={(e) => onQuery({ hours: Number(e.target.value) })}>
            {[1, 2, 4, 6, 12, 24].map((h) => (
              <option key={h} value={h}>{h} h</option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Threshold <b className="mono">{threshold} km</b></span>
          <input
            type="range"
            min={5}
            max={1000}
            step={5}
            value={threshold}
            onChange={(e) => setThreshold(Number(e.target.value))}
            onPointerUp={() => threshold !== query.threshold && onQuery({ threshold })}
            onKeyUp={() => threshold !== query.threshold && onQuery({ threshold })}
          />
        </label>
      </div>

      <div className="top-right">
        <div className="seg view-toggle" role="tablist" aria-label="View">
          <button role="tab" aria-selected={view === "globe"} className={view === "globe" ? "on" : ""} onClick={() => onView("globe")}>3D Globe</button>
          <button role="tab" aria-selected={view === "map"} className={view === "map" ? "on" : ""} onClick={() => onView("map")}>Ground track</button>
        </div>
        <div className={`live ${loading ? "busy" : status === "ALERT" ? "alert" : "ok"}`} title={scenario?.source}>
          <i />
          {loading ? "Propagating" : scenario?.source.replace("CelesTrak / ", "CelesTrak · ") ?? "—"}
        </div>
      </div>
    </header>
  );
}
