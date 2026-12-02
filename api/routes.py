"""JSON API + static hosting for the SpacePlanner web console."""
from __future__ import annotations

import gzip
import hashlib
import os
import threading
from collections import OrderedDict
from pathlib import Path

from astropy.time import Time
from flask import Blueprint, jsonify, request, send_from_directory

from api.scenario import build_scenario
from orbit.tle_fetcher import GROUPS, _offline_tles, fetch_group, offline_mode, parse_tle_text
from orbit.tle_loader import load_tle

bp = Blueprint("spaceplanner_api", __name__)

FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"

DEFAULT_GROUP = os.getenv("TLE_GROUP", "stations").strip() or "stations"
LIMITS = {"satellites": (2, 24), "hours": (1.0, 24.0), "threshold": (1.0, 1000.0)}

_cache: "OrderedDict[tuple, dict]" = OrderedDict()
_cache_lock = threading.Lock()
_CACHE_SIZE = 24


class BadRequest(ValueError):
    pass


def _number(raw, name, cast, default):
    if raw is None or raw == "":
        value = default
    else:
        try:
            value = cast(raw)
        except (TypeError, ValueError):
            raise BadRequest(f"'{name}' must be a number") from None
    lo, hi = LIMITS[name]
    return max(lo, min(hi, value))


def _start_time(raw, satellites, source):
    if raw:
        try:
            return Time(raw.rstrip("Z"), format="isot", scale="utc")
        except ValueError:
            raise BadRequest("'start' must be an ISO-8601 UTC time") from None
    now = Time.now().utc
    if source.startswith("Offline"):
        # Old bundled elements: start at their own epoch rather than pretend
        # they are current.
        return load_tle(satellites[0][1], satellites[0][2]).epoch
    if source.startswith("Custom"):
        # Pasted elements that are already several days old start at their
        # newest epoch, so they are not propagated far outside their validity.
        newest = max((load_tle(l1, l2).epoch for _n, l1, l2 in satellites), key=lambda t: t.jd)
        if (now - newest).to_value("day") > 3:
            return newest
    return Time(int(now.unix // 60) * 60, format="unix", scale="utc")  # minute-aligned → cacheable


def _cached_scenario(key, builder):
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    result = builder()
    with _cache_lock:
        _cache[key] = result
        while len(_cache) > _CACHE_SIZE:
            _cache.popitem(last=False)
    return result


@bp.after_app_request
def _compress(response):
    """gzip JSON API payloads (scenarios are a few hundred KB uncompressed)."""
    if (request.path.startswith("/api/") and response.status_code == 200
            and not response.direct_passthrough
            and "gzip" in request.headers.get("Accept-Encoding", "")
            and response.mimetype == "application/json"
            and "Content-Encoding" not in response.headers):
        data = gzip.compress(response.get_data(), compresslevel=5)
        response.set_data(data)
        response.headers["Content-Encoding"] = "gzip"
        response.headers["Content-Length"] = str(len(data))
        response.headers.add("Vary", "Accept-Encoding")
    return response


@bp.errorhandler(BadRequest)
def _bad_request(exc):
    return jsonify({"error": str(exc)}), 400


@bp.get("/api/meta")
def meta():
    return jsonify({
        "service": "spaceplanner",
        "default_group": DEFAULT_GROUP,
        "groups": [{"id": k, "label": v} for k, v in GROUPS.items()],
        "offline": offline_mode(),
        "limits": {
            "satellites": {"min": LIMITS["satellites"][0], "max": LIMITS["satellites"][1], "default": 10},
            "hours": {"min": LIMITS["hours"][0], "max": LIMITS["hours"][1], "default": 6},
            "threshold_km": {"min": LIMITS["threshold"][0], "max": LIMITS["threshold"][1], "default": 50},
        },
        "disclaimer": ("Educational screening estimates. Not an operational probability "
                       "of collision and not a substitute for covariance-based "
                       "conjunction assessment."),
    })


def _scenario_response(satellites, source, source_key, args):
    if len(satellites) < 2:
        raise BadRequest("At least two valid TLE records are needed for pairwise screening")
    hours = _number(args.get("hours"), "hours", float, 6.0)
    threshold = _number(args.get("threshold"), "threshold", float, 50.0)
    start = _start_time(args.get("start"), satellites, source)
    key = (source_key, tuple(s[0] for s in satellites), round(hours, 3),
           round(threshold, 3), start.isot)
    result = _cached_scenario(key, lambda: build_scenario(
        satellites, source, start, hours=hours, threshold_km=threshold))
    return jsonify(result)


@bp.get("/api/scenario")
def scenario_from_group():
    group = (request.args.get("group") or DEFAULT_GROUP).strip()
    if group not in GROUPS and group != "offline":
        raise BadRequest(f"Unknown group '{group}'")
    limit = int(_number(request.args.get("satellites"), "satellites", int, 10))
    if group == "offline":
        satellites, source = _offline_tles(limit), "Offline sample TLEs"
    else:
        satellites, source = fetch_group(group, limit)
    return _scenario_response(satellites, source, f"group:{group}:{source}", request.args)


@bp.post("/api/scenario")
def scenario_from_tles():
    body = request.get_json(silent=True) or {}
    text = body.get("tle_text") or ""
    if len(text) > 200_000:
        raise BadRequest("TLE text is too large")
    limit = LIMITS["satellites"][1]
    satellites = parse_tle_text(text, limit=limit)
    for name, l1, l2 in satellites:
        try:
            load_tle(l1, l2)
        except Exception as exc:  # noqa: BLE001
            raise BadRequest(f"Could not parse TLE for {name}: {exc}") from None
    digest = hashlib.sha1(text.encode()).hexdigest()[:12]
    return _scenario_response(satellites, f"Custom TLEs ({len(satellites)})",
                              f"custom:{digest}", body)


# ── Static frontend (built with `npm run build` in ./frontend) ──

@bp.get("/")
@bp.get("/<path:path>")
def spa(path=""):
    if path.startswith(("api/", "classic", "_dash", "health")):
        return jsonify({"error": "not found"}), 404
    if not FRONTEND_DIST.is_dir():
        return ("<h3>SpacePlanner</h3><p>The web console has not been built. Run "
                "<code>cd frontend && npm install && npm run build</code>, or open the "
                "<a href='/classic/'>classic Dash dashboard</a>.</p>"), 200
    target = (FRONTEND_DIST / path).resolve()
    if path and target.is_relative_to(FRONTEND_DIST) and target.is_file():
        return send_from_directory(FRONTEND_DIST, path)
    return send_from_directory(FRONTEND_DIST, "index.html")
