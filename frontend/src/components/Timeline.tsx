import { formatDuration, formatUtc, utcAt } from "../astro";
import { clock, setClock, useClockTick } from "../clock";
import type { Pair, Scenario } from "../types";

const SPEEDS = [1, 10, 60, 300, 1200];

export default function Timeline({ scenario, selectedPair, onSelectPair }: {
  scenario: Scenario;
  selectedPair: Pair | null;
  onSelectPair: (p: Pair) => void;
}) {
  const t = useClockTick();
  const T = scenario.hours * 3600;
  const pct = (s: number) => `${(s / T) * 100}%`;
  const markers = scenario.alerts.length ? scenario.alerts : [];

  return (
    <div className="timeline glass">
      <div className="tl-controls">
        <button
          className="icon-btn play"
          onClick={() => setClock({ playing: !clock.playing })}
          aria-label={clock.playing ? "Pause" : "Play"}
          title={clock.playing ? "Pause (space)" : "Play (space)"}
        >
          {clock.playing ? (
            <svg viewBox="0 0 24 24"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg>
          ) : (
            <svg viewBox="0 0 24 24"><path d="M7 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L8.5 4.64A1 1 0 0 0 7 5.5z" /></svg>
          )}
        </button>
        <div className="speed-group" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              className={`chip-btn${clock.speed === s ? " on" : ""}`}
              onClick={() => setClock({ speed: s })}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>

      <div className="tl-track-wrap">
        <div className="tl-labels">
          <span className="mono">{formatUtc(utcAt(scenario.epoch_jd, t))}</span>
          <span className="mono muted">T+{formatDuration(t)} / {formatDuration(T)}</span>
        </div>
        <div className="tl-track">
          <div className="tl-fill" style={{ width: pct(t) }} />
          {markers.map((p) => (
            <button
              key={`${p.a}-${p.b}`}
              className={`tl-marker${selectedPair && selectedPair.a === p.a && selectedPair.b === p.b ? " on" : ""}`}
              style={{ left: pct(p.time_to_closest_s) }}
              title={`${p.sat1} ↔ ${p.sat2} · TCA T+${formatDuration(p.time_to_closest_s)}`}
              onClick={() => {
                onSelectPair(p);
                setClock({ t: Math.max(0, p.time_to_closest_s - 120) });
              }}
            />
          ))}
          {selectedPair && !selectedPair.flagged && (
            <span className="tl-marker ghost" style={{ left: pct(selectedPair.time_to_closest_s) }} />
          )}
          <input
            type="range"
            min={0}
            max={T}
            step={1}
            value={t}
            onChange={(e) => setClock({ t: Number(e.target.value) })}
            aria-label="Simulation time"
          />
        </div>
      </div>
    </div>
  );
}
