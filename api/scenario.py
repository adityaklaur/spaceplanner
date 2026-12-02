"""Build a complete, JSON-ready screening scenario for the web UI.

One call propagates every object over the window, converts tracks to
geodetic coordinates, screens every pair (coarse grid → SGP4 refinement),
separates docked / formation objects from real conjunctions and runs the
decision layer on the flagged events.
"""
from __future__ import annotations

import math

import numpy as np
from astropy import units as u
from astropy.time import Time

from ai.mission_planner import build_mission_plan
from orbit.groundtrack import eci_to_geodetic
from orbit.predict_collision import _risk_level, _risk_score, is_co_located, screen_pair
from orbit.propagator import propagate_states
from orbit.tle_loader import load_tle

MU_EARTH = 398600.4418  # km^3 / s^2
TWO_PI = 2.0 * math.pi


def _round_list(values, ndigits):
    out = []
    for v in np.asarray(values, dtype=float).ravel():
        out.append(round(float(v), ndigits) if math.isfinite(v) else None)
    return out


def _intl_designator(line1: str) -> str:
    raw = line1[9:17].strip()
    if len(raw) < 5:
        return raw
    year = int(raw[:2])
    year += 1900 if year >= 57 else 2000
    return f"{year}-{raw[2:]}"


def orbital_elements(orbit, line1: str, at: Time) -> dict:
    """Human-readable mean elements derived from the TLE."""
    s = orbit.satellite
    r_e = s.radiusearthkm
    n_rad_min = float(s.no_kozai)
    period_min = TWO_PI / n_rad_min if n_rad_min > 0 else float("nan")
    a_km = float(s.a) * r_e
    apogee = float(s.alta) * r_e
    perigee = float(s.altp) * r_e
    mean_alt = 0.5 * (apogee + perigee)
    ecc = float(s.ecco)

    if ecc > 0.25:
        regime = "HEO"
    elif 1380 <= period_min <= 1500 and ecc < 0.05:
        regime = "GEO"
    elif mean_alt < 2000:
        regime = "LEO"
    else:
        regime = "MEO"

    return {
        "norad_id": int(s.satnum),
        "intl_designator": _intl_designator(line1),
        "regime": regime,
        "inclination_deg": round(math.degrees(s.inclo), 4),
        "eccentricity": round(ecc, 7),
        "raan_deg": round(math.degrees(s.nodeo), 4),
        "arg_perigee_deg": round(math.degrees(s.argpo), 4),
        "mean_anomaly_deg": round(math.degrees(s.mo), 4),
        "mean_motion_rev_day": round(n_rad_min * 1440.0 / TWO_PI, 8),
        "period_min": round(period_min, 3),
        "semi_major_axis_km": round(a_km, 2),
        "apogee_km": round(apogee, 2),
        "perigee_km": round(perigee, 2),
        "bstar": float(s.bstar),
        "tle_epoch": orbit.epoch.utc.isot[:19] + "Z",
        "tle_age_days": round(float((at - orbit.epoch).to_value("day")), 2),
        # vis-viva speed at the semi-major axis (reference value)
        "mean_speed_km_s": round(math.sqrt(MU_EARTH / a_km), 3) if a_km > 0 else None,
    }


def _plan_fields(row: dict) -> dict:
    keys = ("priority", "decision", "decision_rationale", "recommendation",
            "estimated_delta_v_m_s", "target_miss_distance_km", "maneuver_guidance")
    return {k: row[k] for k in keys if k in row}


def build_scenario(satellites, source: str, start_time, hours: float = 6.0,
                   threshold_km: float = 50.0, screen_step_s: float = 30.0,
                   display_points: int = 480, series_pairs: int = 40) -> dict:
    """Propagate, screen and score ``satellites`` (list of (name, l1, l2))."""
    start = Time(start_time).utc
    hours = float(hours)
    threshold_km = float(threshold_km)
    window_s = hours * 3600.0

    screen_t = np.arange(0.0, window_s + 1e-6, float(screen_step_s))
    display_step = max(10.0, window_s / max(display_points - 1, 1))
    display_t = np.linspace(0.0, window_s, int(round(window_s / display_step)) + 1)

    sats, orbits, screen_pos, warnings = [], [], [], []
    for index, (name, line1, line2) in enumerate(satellites):
        entry = {"index": index, "name": name.strip(), "tle": [line1, line2]}
        try:
            orbit = load_tle(line1, line2)
            pos_s, _v, _ok = propagate_states(orbit, start, screen_t)
            pos_d, vel_d, ok_d = propagate_states(orbit, start, display_t)
            if not ok_d.any():
                raise RuntimeError("SGP4 could not propagate this object in the window "
                                   "(it may have decayed)")
            entry["elements"] = orbital_elements(orbit, line1, start)
            entry["status"] = "ok" if ok_d.all() else "partial"
            entry["_pos"], entry["_vel"], entry["_ok"] = pos_d, vel_d, ok_d
            if abs(entry["elements"]["tle_age_days"]) > 14:
                warnings.append(f"{entry['name']}: TLE is {entry['elements']['tle_age_days']:.0f} "
                                "days from the window start; accuracy degrades with TLE age.")
            orbits.append(orbit)
            screen_pos.append(pos_s)
        except Exception as exc:  # noqa: BLE001 — report per-object failures
            entry["status"] = "error"
            entry["error"] = str(exc)
            orbits.append(None)
            screen_pos.append(None)
        sats.append(entry)

    valid = [s for s in sats if s["status"] != "error"]

    # ── Geodetic tracks (one Astropy transform for all objects) ──
    if valid:
        stacked = np.concatenate([s["_pos"] for s in valid])
        stacked_t = np.tile(display_t, len(valid))
        finite = np.isfinite(stacked).all(axis=1)
        lat = np.full(len(stacked), np.nan)
        lon = np.full(len(stacked), np.nan)
        alt = np.full(len(stacked), np.nan)
        if finite.any():
            la, lo, h = eci_to_geodetic(stacked[finite], stacked_t[finite], start)
            lat[finite], lon[finite], alt[finite] = la, lo, h
        n = len(display_t)
        for k, s in enumerate(valid):
            sl = slice(k * n, (k + 1) * n)
            speed = np.linalg.norm(s["_vel"], axis=1)
            s["track"] = {
                "teme": _round_list(s["_pos"], 2),          # flattened x,y,z
                "lat": _round_list(lat[sl], 4),
                "lon": _round_list(lon[sl], 4),
                "alt_km": _round_list(alt[sl], 2),
                "speed_km_s": _round_list(speed, 4),
            }

    # ── Pairwise screening ──
    pairs = []
    for i in range(len(sats)):
        for j in range(i + 1, len(sats)):
            a, b = sats[i], sats[j]
            if a["status"] == "error" or b["status"] == "error":
                continue
            best = screen_pair(orbits[i], orbits[j], screen_pos[i], screen_pos[j],
                               start, screen_step_s)
            if best is None:
                continue
            rng = np.linalg.norm(a["_pos"] - b["_pos"], axis=1)
            rel_speed = np.linalg.norm(a["_vel"] - b["_vel"], axis=1)
            co_located = is_co_located(rng, rel_speed, threshold_km)
            miss = best["miss_distance_km"]
            score = _risk_score(miss, threshold_km, best["time_to_closest_s"],
                                best["relative_speed_km_s"])
            pairs.append({
                "a": i, "b": j,
                "sat1": a["name"], "sat2": b["name"],
                "miss_distance_km": round(miss, 3),
                "coarse_distance_km": round(best["coarse_distance_km"], 3),
                "time_to_closest_s": round(best["time_to_closest_s"], 2),
                "tca": (start + best["time_to_closest_s"] * u.s).isot[:23] + "Z",
                "relative_speed_km_s": round(best["relative_speed_km_s"], 4),
                "risk_score": round(score, 1),
                "risk_level": _risk_level(score),
                "co_located": co_located,
                "flagged": bool(miss <= threshold_km and not co_located),
                "_range": rng,
            })
    pairs.sort(key=lambda p: (p["miss_distance_km"], p["time_to_closest_s"]))

    # Range-vs-time series only for the closest pairs (keeps payload small).
    for rank, p in enumerate(pairs):
        rng = p.pop("_range")
        if rank < series_pairs:
            p["range_km"] = _round_list(rng, 2)

    # ── Decision layer on genuine conjunctions ──
    flagged = [p for p in pairs if p["flagged"]]
    plan = build_mission_plan(
        [{**p, "step": 0} for p in flagged],
        target_miss_distance_km=max(75.0, threshold_km * 1.5),
    )
    by_key = {(p["a"], p["b"]): p for p in flagged}
    alerts = []
    for row in plan:
        pair = by_key[(row["a"], row["b"])]
        pair.update(_plan_fields(row))
        alerts.append({k: v for k, v in pair.items() if k != "range_km"})

    for s in sats:
        for key in ("_pos", "_vel", "_ok"):
            s.pop(key, None)

    closest = pairs[0] if pairs else None
    co_count = sum(p["co_located"] for p in pairs)
    if co_count:
        warnings.append(f"{co_count} pair(s) are docked or flying in formation "
                        "(inside the threshold for the whole window at near-zero relative "
                        "speed); they are shown but not treated as conjunctions.")

    return {
        "source": source,
        "epoch": start.isot[:23] + "Z",
        "epoch_jd": float(start.jd),
        "hours": hours,
        "threshold_km": threshold_km,
        "screen_step_s": float(screen_step_s),
        "refine_step_s": 1.0,
        "times_s": _round_list(display_t, 2),
        "satellites": sats,
        "pairs": pairs,
        "alerts": alerts,
        "warnings": warnings,
        "summary": {
            "satellites": len(sats),
            "tracked": len(valid),
            "pairs": len(pairs),
            "flagged": len(alerts),
            "co_located": co_count,
            "status": "ALERT" if alerts else "CLEAR",
            "closest": None if closest is None else {
                "sat1": closest["sat1"], "sat2": closest["sat2"],
                "miss_distance_km": closest["miss_distance_km"],
                "co_located": closest["co_located"],
            },
        },
    }
