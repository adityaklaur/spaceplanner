"""Conjunction screening for propagated satellite trajectories."""
import numpy as np


def _risk_score(miss_distance_km, threshold_km, lead_time_s, relative_speed_km_s):
    """Transparent risk score for prioritisation (not collision probability)."""
    distance_term = np.clip(1.0 - miss_distance_km / max(threshold_km, 1e-9), 0.0, 1.0)
    lead_term = np.clip(1.0 - lead_time_s / (6.0 * 3600.0), 0.0, 1.0)
    speed_term = np.clip(relative_speed_km_s / 15.0, 0.0, 1.0)
    return float(100.0 * (0.65 * distance_term + 0.20 * lead_term + 0.15 * speed_term))


def _risk_level(score):
    if score >= 75:
        return "CRITICAL"
    if score >= 50:
        return "HIGH"
    if score >= 25:
        return "MODERATE"
    return "LOW"


def segment_minima(rel):
    """Closest approach inside every sample interval of a relative trajectory.

    ``rel`` is the relative position (N, 3). For each interval ``k`` the relative
    motion is linearly interpolated between samples ``k`` and ``k + 1``.

    Returns ``(distance, fraction)`` arrays of length ``N - 1``; ``fraction`` is
    the position of the minimum inside the interval (0..1). Intervals touching a
    NaN sample return ``inf``.
    """
    rel = np.asarray(rel, dtype=float)
    r0 = rel[:-1]
    dr = rel[1:] - rel[:-1]
    denom = np.einsum("ij,ij->i", dr, dr)
    with np.errstate(invalid="ignore", divide="ignore"):
        fraction = np.where(denom > 1e-16, -np.einsum("ij,ij->i", r0, dr) / denom, 0.0)
    fraction = np.clip(np.nan_to_num(fraction, nan=0.0), 0.0, 1.0)
    closest = r0 + fraction[:, None] * dr
    distance = np.linalg.norm(closest, axis=1)
    distance = np.where(np.isfinite(distance), distance, np.inf)
    return distance, fraction


def closest_approach(p1, p2, time_step_seconds):
    """Interpolated closest approach between two sampled trajectories.

    Returns a dict with ``miss_distance_km``, ``time_to_closest_s``, ``step``,
    ``relative_speed_km_s`` and ``segment`` (interval index), or ``None`` when
    the trajectories have no valid samples in common.
    """
    p1 = np.asarray(p1, dtype=float)
    p2 = np.asarray(p2, dtype=float)
    n = min(len(p1), len(p2))
    if n == 0:
        return None
    dt = float(time_step_seconds)
    rel = p1[:n] - p2[:n]

    if n == 1:
        distance = float(np.linalg.norm(rel[0]))
        if not np.isfinite(distance):
            return None
        return {"miss_distance_km": distance, "time_to_closest_s": 0.0, "step": 0,
                "relative_speed_km_s": 0.0, "segment": 0}

    distance, fraction = segment_minima(rel)
    k = int(np.argmin(distance))
    if not np.isfinite(distance[k]):
        return None
    f = float(fraction[k])
    return {
        "miss_distance_km": float(distance[k]),
        "time_to_closest_s": (k + f) * dt,
        "step": min(k + int(f >= 0.5), n - 1),
        "relative_speed_km_s": float(np.linalg.norm(rel[k + 1] - rel[k]) / dt),
        "segment": k,
    }


def predict_collisions(sat_positions, threshold_km=50.0, time_step_seconds=60.0):
    """Screen every satellite pair for its closest approach.

    A linear interpolation is performed between each pair of sampled points so
    the closest approach is not restricted to the discrete propagation grid.
    This is suitable for an educational screening dashboard; operational
    conjunction assessment requires covariance data and higher-fidelity tools.
    """
    alerts = []
    names = list(sat_positions.keys())
    dt = float(time_step_seconds)
    if dt <= 0:
        raise ValueError("time_step_seconds must be positive")

    for i in range(len(names)):
        for j in range(i + 1, len(names)):
            sat1, sat2 = names[i], names[j]
            ca = closest_approach(sat_positions[sat1], sat_positions[sat2], dt)
            if ca is None or ca["miss_distance_km"] > float(threshold_km):
                continue
            score = _risk_score(ca["miss_distance_km"], float(threshold_km),
                                ca["time_to_closest_s"], ca["relative_speed_km_s"])
            alerts.append({
                "sat1": sat1,
                "sat2": sat2,
                "miss_distance_km": ca["miss_distance_km"],
                "time_to_closest_s": ca["time_to_closest_s"],
                "step": ca["step"],
                "relative_speed_km_s": ca["relative_speed_km_s"],
                "risk_score": score,
                "risk_level": _risk_level(score),
            })

    alerts.sort(key=lambda a: (a["miss_distance_km"], a["time_to_closest_s"]))
    return alerts


# ─────────────────────────────────────────────────────────────────────────────
# High-resolution screening used by the web API
# ─────────────────────────────────────────────────────────────────────────────

def candidate_segments(distance, max_candidates=3):
    """Indices of the most promising local minima of a segment-distance series."""
    d = np.asarray(distance, dtype=float)
    if d.size == 0:
        return []
    left = np.concatenate(([np.inf], d[:-1]))
    right = np.concatenate((d[1:], [np.inf]))
    local = np.flatnonzero((d <= left) & (d <= right) & np.isfinite(d))
    if local.size == 0:
        return []
    order = local[np.argsort(d[local])]
    return [int(k) for k in order[:max_candidates]]


def refine_tca(orbit1, orbit2, start_time, t_lo, t_hi, step_s=1.0):
    """Refine a time of closest approach by direct SGP4 re-propagation.

    Both objects are propagated on a ``step_s`` grid inside ``[t_lo, t_hi]``
    (seconds from ``start_time``); the minimum is then polished with a
    parabolic fit through the three samples around it. The relative speed is
    taken from the SGP4 velocity vectors, not from finite differences.
    """
    from orbit.propagator import propagate_states  # local import: avoid cycle

    t_lo = max(0.0, float(t_lo))
    t_hi = max(t_lo + step_s, float(t_hi))
    t = np.arange(t_lo, t_hi + step_s * 0.5, step_s)
    r1, v1, ok1 = propagate_states(orbit1, start_time, t)
    r2, v2, ok2 = propagate_states(orbit2, start_time, t)
    rng = np.linalg.norm(r1 - r2, axis=1)
    rng = np.where(ok1 & ok2, rng, np.inf)
    i = int(np.argmin(rng))
    if not np.isfinite(rng[i]):
        return None

    t_best = float(t[i])
    if 0 < i < len(t) - 1 and np.isfinite(rng[i - 1]) and np.isfinite(rng[i + 1]):
        # Parabola through (−h, a), (0, b), (+h, c): vertex offset.
        a, b, c = rng[i - 1], rng[i], rng[i + 1]
        curvature = a - 2.0 * b + c
        if curvature > 1e-12:
            t_best += float(np.clip(0.5 * step_s * (a - c) / curvature, -step_s, step_s))

    rb1, vb1, okb1 = propagate_states(orbit1, start_time, [t_best])
    rb2, vb2, okb2 = propagate_states(orbit2, start_time, [t_best])
    if not (okb1[0] and okb2[0]):
        return None
    rel_r = rb1[0] - rb2[0]
    rel_v = vb1[0] - vb2[0]
    return {
        "miss_distance_km": float(np.linalg.norm(rel_r)),
        "time_to_closest_s": t_best,
        "relative_speed_km_s": float(np.linalg.norm(rel_v)),
        "range_rate_km_s": float(np.dot(rel_r, rel_v) / max(np.linalg.norm(rel_r), 1e-9)),
    }


def screen_pair(orbit1, orbit2, p1, p2, start_time, time_step_seconds,
                max_candidates=3, refine_step_s=1.0):
    """Coarse-to-fine closest approach for one pair.

    1. Linear-interpolated minima on the coarse screening grid.
    2. The best ``max_candidates`` local minima are re-propagated with SGP4 at
       ``refine_step_s`` resolution (± one grid interval) and the global best
       is kept.
    """
    dt = float(time_step_seconds)
    p1 = np.asarray(p1, dtype=float)
    p2 = np.asarray(p2, dtype=float)
    n = min(len(p1), len(p2))
    if n < 2:
        return None
    distance, fraction = segment_minima(p1[:n] - p2[:n])
    best = None
    for k in candidate_segments(distance, max_candidates):
        refined = refine_tca(orbit1, orbit2, start_time, (k - 1) * dt, (k + 2) * dt, refine_step_s)
        if refined and (best is None or refined["miss_distance_km"] < best["miss_distance_km"]):
            best = {**refined, "coarse_distance_km": float(distance[k])}
    return best


def is_co_located(range_km, relative_speeds_km_s, threshold_km):
    """True for docked / formation-flying objects.

    Such pairs stay inside the threshold for the whole window while barely
    moving relative to each other, so they are not conjunctions in the
    collision-avoidance sense (e.g. ISS modules that share one TLE family).
    """
    r = np.asarray(range_km, dtype=float)
    v = np.asarray(relative_speeds_km_s, dtype=float)
    r = r[np.isfinite(r)]
    v = v[np.isfinite(v)]
    if r.size == 0 or v.size == 0:
        return False
    return bool(r.max() <= float(threshold_km) and np.median(v) < 0.05)
