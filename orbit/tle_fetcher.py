"""Fetch current TLE snapshots from CelesTrak with an offline fallback."""
from pathlib import Path
import os
import threading
import time

import requests

CELESTRAK_GP_URL = "https://celestrak.org/NORAD/elements/gp.php"
_LAST_SOURCE = "Offline fallback"

# CelesTrak updates GP data a few times a day and asks clients not to
# re-download the same group more often than every two hours.
CACHE_TTL_S = 2 * 3600
_cache = {}  # group -> (fetched_at_epoch_s, text)
_cache_lock = threading.Lock()

# Groups offered in the web UI (CelesTrak GP group id -> label).
GROUPS = {
    "stations": "Space stations",
    "visual": "100 brightest",
    "weather": "Weather",
    "noaa": "NOAA",
    "science": "Science",
    "gps-ops": "GPS operational",
    "galileo": "Galileo",
    "geo": "Geostationary",
    "starlink": "Starlink",
    "oneweb": "OneWeb",
    "cosmos-1408-debris": "Cosmos 1408 debris",
    "last-30-days": "Launched last 30 days",
}


def _parse_three_line_tles(text: str, limit: int = 5):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    satellites = []
    i = 0
    while i + 2 < len(lines) and len(satellites) < limit:
        name, tle1, tle2 = lines[i], lines[i + 1], lines[i + 2]
        if tle1.startswith("1 ") and tle2.startswith("2 "):
            satellites.append((name, tle1, tle2))
            i += 3
        else:
            # Be tolerant of unexpected headers instead of indexing blindly.
            i += 1
    return satellites


def parse_tle_text(text: str, limit: int = 50):
    """Parse pasted TLE text in 3-line (name + 2 lines) or bare 2-line form."""
    lines = [line.strip() for line in (text or "").splitlines() if line.strip()]
    satellites = []
    i = 0
    while i < len(lines) and len(satellites) < limit:
        line = lines[i]
        if line.startswith("1 ") and i + 1 < len(lines) and lines[i + 1].startswith("2 "):
            name = f"NORAD {line[2:7].strip()}"
            satellites.append((name, line, lines[i + 1]))
            i += 2
        elif (i + 2 < len(lines) and lines[i + 1].startswith("1 ")
              and lines[i + 2].startswith("2 ")):
            name = line[2:].strip() if line.startswith("0 ") else line
            satellites.append((name, lines[i + 1], lines[i + 2]))
            i += 3
        else:
            i += 1
    return satellites


def _offline_tles(limit: int = 5):
    sample_path = Path(__file__).with_name("sample_tles.txt")
    if not sample_path.exists():
        raise RuntimeError("Offline TLE fallback file is missing")
    satellites = _parse_three_line_tles(sample_path.read_text(encoding="utf-8"), limit)
    if not satellites:
        raise RuntimeError("Offline TLE fallback file contains no valid records")
    return satellites


def get_tle_source() -> str:
    return _LAST_SOURCE


def offline_mode() -> bool:
    return os.getenv("TLE_OFFLINE", "0").strip().lower() in {"1", "true", "yes", "on"}


def _download_group(group: str, timeout: float = 8.0) -> str:
    """Return the TLE text for a CelesTrak group, using the in-memory cache."""
    now = time.time()
    with _cache_lock:
        hit = _cache.get(group)
        if hit and now - hit[0] < CACHE_TTL_S:
            return hit[1]

    params = {"GROUP": group, "FORMAT": "tle"}
    headers = {"User-Agent": "SpacePlanner/1.1 educational-orbit-dashboard"}
    last_error = None
    for attempt in range(2):
        try:
            response = requests.get(CELESTRAK_GP_URL, params=params,
                                    headers=headers, timeout=timeout)
            response.raise_for_status()
            text = response.text
            if not _parse_three_line_tles(text, limit=1):
                raise requests.RequestException(f"no TLE records in response for '{group}'")
            with _cache_lock:
                _cache[group] = (time.time(), text)
            return text
        except requests.RequestException as exc:
            last_error = exc
            print(f"TLE fetch '{group}' attempt {attempt + 1}/2 failed: {exc}")
            if attempt < 1:
                time.sleep(1.0)

    # Serve a stale copy rather than nothing.
    with _cache_lock:
        hit = _cache.get(group)
    if hit:
        return hit[1]
    raise RuntimeError(f"CelesTrak group '{group}' unavailable: {last_error}")


def fetch_group(group: str, limit: int = 8):
    """Fetch up to ``limit`` objects from a CelesTrak group.

    Returns ``(satellites, source_label)``; falls back to the bundled sample
    TLEs (and says so in the label) when offline or when CelesTrak fails.
    """
    if offline_mode():
        return _offline_tles(limit), "Offline sample TLEs"
    try:
        text = _download_group(group)
        return _parse_three_line_tles(text, limit), f"CelesTrak / {group}"
    except RuntimeError as exc:
        print(exc)
        return _offline_tles(limit), "Offline sample TLEs (CelesTrak unavailable)"


def fetch_multiple_tles(limit: int = 5):
    """Fetch a small current TLE set.

    ``TLE_GROUP`` can be set on Railway to another CelesTrak group.  The
    default ``weather`` group is deliberately compact and reliable for a demo.
    """
    global _LAST_SOURCE
    group = os.getenv("TLE_GROUP", "weather").strip() or "weather"
    satellites, source = fetch_group(group, limit)
    _LAST_SOURCE = "Offline sample TLEs" if source.startswith("Offline") else source
    print(f"TLE snapshot: {_LAST_SOURCE} ({len(satellites)} objects)")
    return satellites
