import { useState } from "react";
import { formatDuration, formatKm } from "../astro";
import { DECISION_COLOR, RISK_COLOR, satColor, setClock } from "../clock";
import type { Pair, Scenario } from "../types";
import RangeChart from "./RangeChart";

type Filter = "flagged" | "all";

const samePair = (a: Pair | null, b: Pair) => !!a && a.a === b.a && a.b === b.b;

export default function ConjunctionPanel({
  scenario,
  selected,
  onSelect,
}: {
  scenario: Scenario;
  selected: Pair | null;
  onSelect: (p: Pair | null) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [hideDocked, setHideDocked] = useState(true);
  const { summary } = scenario;
  const alert = summary.status === "ALERT";

  let rows = filter === "flagged" ? scenario.alerts : scenario.pairs;
  if (hideDocked) rows = rows.filter((p) => !p.co_located);
  const closestReal = scenario.pairs.find((p) => !p.co_located);
  const sel = selected ? scenario.pairs.find((p) => samePair(selected, p)) ?? selected : null;
  const plan = sel ? scenario.alerts.find((p) => samePair(sel, p)) : undefined;

  return (
    <section className="panel glass conj-panel" aria-label="Conjunction screening">
      <div className={`status-hero ${alert ? "is-alert" : "is-clear"}`}>
        <div className="status-ring" aria-hidden />
        <div>
          <div className="status-kicker">Conjunction screening</div>
          <div className="status-title">
            {alert ? `${summary.flagged} conjunction${summary.flagged > 1 ? "s" : ""} flagged` : "All clear"}
          </div>
          <div className="status-sub">
            {alert
              ? `Inside ${scenario.threshold_km} km within the next ${scenario.hours} h`
              : `No pair comes within ${scenario.threshold_km} km in the next ${scenario.hours} h`}
          </div>
        </div>
      </div>

      <div className="stats">
        <div><b>{summary.pairs}</b><span>pairs screened</span></div>
        <div><b>{closestReal ? formatKm(closestReal.miss_distance_km) : "—"}</b><span>closest approach</span></div>
        <div><b>{summary.co_located}</b><span>docked pairs</span></div>
      </div>

      {sel && (
        <div className="pair-detail">
          <div className="pd-head">
            <div className="pd-title">{sel.sat1} <em>↔</em> {sel.sat2}</div>
            <button className="icon-btn small" onClick={() => onSelect(null)} aria-label="Close pair details">×</button>
          </div>
          <div className="pd-grid">
            <div><span>Miss distance</span><b className="mono">{formatKm(sel.miss_distance_km)}</b></div>
            <div><span>Time to TCA</span><b className="mono">T+{formatDuration(sel.time_to_closest_s)}</b></div>
            <div><span>Relative speed</span><b className="mono">{sel.relative_speed_km_s.toFixed(3)} km/s</b></div>
            <div>
              <span>Screening score</span>
              <b className="mono" style={{ color: RISK_COLOR[sel.risk_level] }}>
                {sel.risk_score.toFixed(0)}/100 {sel.risk_level}
              </b>
            </div>
          </div>
          <RangeChart pair={sel} times={scenario.times_s} threshold={scenario.threshold_km} />
          {sel.co_located && (
            <p className="note ok">
              These objects stay within {scenario.threshold_km} km for the whole window at near-zero relative
              speed — they are docked or flying in formation, so this is not a conjunction.
            </p>
          )}
          {plan && (
            <div className="decision" style={{ "--c": DECISION_COLOR[plan.decision ?? "WATCH"] } as React.CSSProperties}>
              <div className="decision-head">
                <span className="tag">{plan.priority} · {plan.decision}</span>
                <span className="mono dv">Δv ≈ {plan.estimated_delta_v_m_s?.toFixed(2)} m/s</span>
              </div>
              <p>{plan.decision_rationale}.</p>
              <p className="muted">{plan.recommendation}</p>
              <p className="muted">{plan.maneuver_guidance} (target miss distance {plan.target_miss_distance_km?.toFixed(0)} km).</p>
            </div>
          )}
          <div className="pd-foot muted small">
            TCA {sel.tca.replace("T", " ").slice(0, 19)} UTC · refined from a {scenario.screen_step_s}s grid
            ({formatKm(sel.coarse_distance_km)}) with 1 s SGP4 re-propagation
          </div>
        </div>
      )}

      <div className="list-tools">
        <div className="seg" role="tablist">
          <button role="tab" aria-selected={filter === "all"} className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
            Closest pairs
          </button>
          <button role="tab" aria-selected={filter === "flagged"} className={filter === "flagged" ? "on" : ""} onClick={() => setFilter("flagged")}>
            Flagged <span className="pill">{summary.flagged}</span>
          </button>
        </div>
        <label className="check">
          <input type="checkbox" checked={hideDocked} onChange={(e) => setHideDocked(e.target.checked)} />
          Hide docked
        </label>
      </div>

      <ul className="pair-list">
        {rows.length === 0 && (
          <li className="empty">
            {filter === "flagged" ? "Nothing inside the screening threshold." : "No pairs to show."}
          </li>
        )}
        {rows.slice(0, 60).map((p) => {
          const on = samePair(sel, p);
          return (
            <li key={`${p.a}-${p.b}`}>
              <button
                className={`pair-row${on ? " on" : ""}${p.flagged ? " flagged" : ""}`}
                onClick={() => {
                  if (on) return onSelect(null);
                  onSelect(p);
                  setClock({ t: Math.max(0, p.time_to_closest_s - 90) });
                }}
              >
                <span className="pair-names">
                  <i style={{ background: satColor(p.a) }} />
                  <span>{p.sat1}</span>
                  <em>↔</em>
                  <i style={{ background: satColor(p.b) }} />
                  <span>{p.sat2}</span>
                </span>
                <span className="pair-meta mono">
                  <b>{formatKm(p.miss_distance_km)}</b>
                  <span>T+{formatDuration(p.time_to_closest_s)}</span>
                  {p.co_located ? (
                    <span className="tag docked">DOCKED</span>
                  ) : p.decision ? (
                    <span className="tag" style={{ "--c": DECISION_COLOR[p.decision] } as React.CSSProperties}>
                      {p.priority} {p.decision}
                    </span>
                  ) : (
                    <span className="muted">{p.relative_speed_km_s.toFixed(2)} km/s</span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

    </section>
  );
}
