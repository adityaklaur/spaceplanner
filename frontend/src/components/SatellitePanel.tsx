import { lonAt, sampleIndex, scalarAt } from "../astro";
import { satColor, useClockTick } from "../clock";
import type { Scenario } from "../types";

function fmt(v: number | null, digits = 1, unit = "") {
  return v == null ? "—" : `${v.toFixed(digits)}${unit}`;
}

function latLon(lat: number | null, lon: number | null) {
  if (lat == null || lon == null) return "—";
  return `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : "W"}`;
}

export default function SatellitePanel({
  scenario,
  selected,
  follow,
  onSelect,
  onFollow,
}: {
  scenario: Scenario;
  selected: number | null;
  follow: boolean;
  onSelect: (i: number | null) => void;
  onFollow: (f: boolean) => void;
}) {
  const t = useClockTick();
  const fi = sampleIndex(scenario.times_s, t);
  const sel = selected != null ? scenario.satellites[selected] : null;

  return (
    <section className="panel glass sat-panel" aria-label="Tracked objects">
      <header className="panel-head">
        <h2>Tracked objects</h2>
        <span className="count">{scenario.summary.tracked}</span>
      </header>

      <ul className="sat-list">
        {scenario.satellites.map((s) => {
          const alt = scalarAt(s.track?.alt_km, fi);
          const on = selected === s.index;
          return (
            <li key={s.index}>
              <button
                className={`sat-row${on ? " on" : ""}${s.status === "error" ? " err" : ""}`}
                onClick={() => onSelect(on ? null : s.index)}
                style={{ "--c": satColor(s.index) } as React.CSSProperties}
                title={s.error}
              >
                <i className="dot" />
                <span className="sat-name">{s.name}</span>
                {s.elements && <span className="regime">{s.elements.regime}</span>}
                <span className="sat-alt mono">{s.status === "error" ? "failed" : fmt(alt, 0, " km")}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {sel && sel.elements && (
        <div className="sat-detail" style={{ "--c": satColor(sel.index) } as React.CSSProperties}>
          <div className="detail-head">
            <div>
              <div className="detail-name">{sel.name}</div>
              <div className="muted small mono">
                NORAD {sel.elements.norad_id} · {sel.elements.intl_designator}
              </div>
            </div>
            <label className="switch" title="Keep the camera on this object">
              <input type="checkbox" checked={follow} onChange={(e) => onFollow(e.target.checked)} />
              <span>Follow</span>
            </label>
          </div>
          <div className="live-grid">
            <div><span>Altitude</span><b className="mono">{fmt(scalarAt(sel.track?.alt_km, fi), 1, " km")}</b></div>
            <div><span>Speed</span><b className="mono">{fmt(scalarAt(sel.track?.speed_km_s, fi), 3, " km/s")}</b></div>
            <div className="wide"><span>Sub-satellite point</span><b className="mono">{latLon(scalarAt(sel.track?.lat, fi), lonAt(sel.track?.lon, fi))}</b></div>
          </div>
          <dl className="elements">
            <div><dt>Inclination</dt><dd>{sel.elements.inclination_deg.toFixed(2)}°</dd></div>
            <div><dt>Period</dt><dd>{sel.elements.period_min.toFixed(1)} min</dd></div>
            <div><dt>Perigee</dt><dd>{sel.elements.perigee_km.toFixed(0)} km</dd></div>
            <div><dt>Apogee</dt><dd>{sel.elements.apogee_km.toFixed(0)} km</dd></div>
            <div><dt>Eccentricity</dt><dd>{sel.elements.eccentricity.toFixed(5)}</dd></div>
            <div><dt>RAAN</dt><dd>{sel.elements.raan_deg.toFixed(2)}°</dd></div>
            <div><dt>Rev / day</dt><dd>{sel.elements.mean_motion_rev_day.toFixed(3)}</dd></div>
            <div><dt>B*</dt><dd>{sel.elements.bstar.toExponential(2)}</dd></div>
          </dl>
          <div className={`tle-age${Math.abs(sel.elements.tle_age_days) > 14 ? " stale" : ""}`}>
            TLE epoch {sel.elements.tle_epoch.replace("T", " ").replace("Z", " UTC")} ·{" "}
            {Math.abs(sel.elements.tle_age_days).toFixed(1)} days {sel.elements.tle_age_days >= 0 ? "old" : "ahead"}
          </div>
        </div>
      )}
    </section>
  );
}
