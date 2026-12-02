"""Orbit propagation using SGP4."""
import numpy as np
from astropy.time import Time

from orbit.tle_loader import TLEOrbit


def _split_jd(base_jd: float, seconds):
    """Split ``base_jd + seconds`` into whole/fractional Julian dates.

    SGP4 accepts the date as two parts to keep sub-millisecond precision.
    """
    jd_value = float(base_jd) + np.asarray(seconds, dtype=float) / 86400.0
    jd_whole = np.floor(jd_value)
    return jd_whole, jd_value - jd_whole


def propagate_states(orbit: TLEOrbit, start_time, seconds):
    """Vectorized SGP4 propagation.

    Parameters
    ----------
    orbit : TLEOrbit
        Parsed SGP4 satellite.
    start_time : astropy.time.Time or compatible
        Time origin for ``seconds``.
    seconds : array-like
        Offsets from ``start_time`` in seconds.

    Returns
    -------
    positions_km, velocities_km_s : ndarray, shape (N, 3)
        TEME state vectors. Samples SGP4 could not propagate (decayed object,
        eccentricity out of range, ...) are ``NaN``.
    ok : ndarray of bool, shape (N,)
        True where SGP4 returned error code 0.
    """
    jd_whole, jd_fraction = _split_jd(Time(start_time).utc.jd, seconds)
    errors, positions, velocities = orbit.satellite.sgp4_array(jd_whole, jd_fraction)
    ok = np.asarray(errors) == 0
    positions = np.asarray(positions, dtype=float)
    velocities = np.asarray(velocities, dtype=float)
    positions[~ok] = np.nan
    velocities[~ok] = np.nan
    return positions, velocities, ok


def propagate_orbit(
    orbit: TLEOrbit,
    duration_hours: float = 2,
    steps: int = 60,
    start_time=None,
):
    """Propagate a TLE orbit over a simulation window.

    Parameters
    ----------
    orbit : TLEOrbit
        Parsed SGP4 satellite.
    duration_hours : float
        Length of the future screening window.
    steps : int
        Number of samples in the window.
    start_time : astropy.time.Time or compatible, optional
        Common propagation start time. If omitted, current UTC is used.

    Returns
    -------
    times_seconds : ndarray
        Seconds from ``start_time``.
    positions_km : ndarray, shape (N, 3)
        TEME position vectors in kilometres.
    """
    if duration_hours <= 0:
        raise ValueError("duration_hours must be positive")
    if steps < 2:
        raise ValueError("steps must be at least 2")

    start = Time.now() if start_time is None else Time(start_time)
    times = np.linspace(0.0, float(duration_hours) * 3600.0, int(steps))
    positions, _velocities, ok = propagate_states(orbit, start, times)
    if not ok.all():
        raise RuntimeError("SGP4 propagation failed for part of the window")
    return times, positions
