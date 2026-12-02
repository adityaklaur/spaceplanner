# 🛰️ SpacePlanner — Satellite Conjunction Screening Console

**Live demo: https://spaceplanner-two.vercel.app**

SpacePlanner loads current TLEs from CelesTrak, propagates the satellites with **SGP4** and screens every pair for close approaches. The results are shown in an interactive mission-control console: a real-time **3D globe** with day/night lighting, **ground tracks**, a playback **timeline** and an explainable decision layer for each flagged conjunction.

![3D globe view](docs/console-globe.jpg)

![Ground-track view](docs/console-map.jpg)

> **Important:** conjunction and maneuver outputs are educational screening estimates. They are not an operational probability of collision (Pc) and do not replace covariance-based conjunction assessment or flight-dynamics review.

## Features

**Web console** (`/`, React + Three.js)
- Photo-real 3D Earth: NASA Blue Marble day texture, city lights on the night side, ocean sun-glint and an atmosphere glow. Earth is rotated by Greenwich sidereal time and lit by the true sun direction for the simulated instant.
- Orbits drawn in the inertial (TEME) frame, with fading trails behind each satellite. Click any satellite to inspect it, or follow it with the camera.
- 2D ground-track map with a live day/night terminator and city lights.
- Timeline with play/pause, 1×–1200× speed, scrubbing, and markers at each flagged time of closest approach (TCA).
- Conjunction panel: all-pairs ranking, flagged events with P1–P4 decisions and Δv estimates, and a log-scale range-vs-time chart. Click the chart to seek.
- Live readouts per object: altitude, speed, sub-satellite point, mean orbital elements and TLE age.
- Pick any of 12 CelesTrak groups, or paste your own TLEs.
- Shareable URL state (`#group=stations&n=10&h=6&km=50`) and keyboard shortcuts (Space, ←/→, Esc, L).
- Responsive layout that works on phones.

**Screening engine**
- Vectorized SGP4 propagation (`sgp4_array`) with velocities.
- Coarse-to-fine closest approach: the trajectory is sampled on a 30 s grid with a linear-interpolated minimum in each interval. The best local minima are then re-propagated with SGP4 at 1 s resolution and polished with a parabolic fit. Relative speed comes from the SGP4 velocity vectors.
- **Docked / formation detection.** ISS and Tiangong modules share one orbit in CelesTrak data, so a naive screen reports them as 0 km "collisions". Pairs that stay inside the threshold for the whole window at near-zero relative speed are labelled DOCKED and excluded from alerts.
- Transparent risk score and decision layer: WATCH / MONITOR / PREPARE / ESCALATE, with a linearized Δv screening estimate.
- Polite CelesTrak usage: each group is cached for 2 hours, a stale copy is served if a later fetch fails, and the bundled sample TLEs are the offline fallback.

**Classic dashboard** — the original Dash/Plotly dashboard is still available at `/classic/`.

## Architecture

```text
CelesTrak GP (TLE)  ──►  tle_fetcher (2 h cache, offline fallback)
                                   │
                                   ▼
                     SGP4 (vectorized, TEME r & v)
                                   │
        ┌──────────────────────────┼──────────────────────────┐
        ▼                          ▼                          ▼
 TEME → ITRS → geodetic   pairwise screening            orbital elements
   (Astropy)              30 s grid → 1 s SGP4 refine
        │                 docked/formation filter
        │                          │
        │                 decision layer (ai/)
        └──────────────┬───────────┘
                       ▼
          Flask JSON API  /api/scenario  (gzip, LRU cache)
                       │
        ┌──────────────┴───────────────┐
        ▼                              ▼
 React + Three.js console (/)    Dash dashboard (/classic/)
```

## Project structure

```text
spaceplanner/
├── ai/mission_planner.py      # decision layer (P1–P4, rationale, Δv)
├── api/
│   ├── scenario.py            # builds the full screening scenario (JSON)
│   └── routes.py              # /api/meta, /api/scenario, static console
├── dashboard/app.py           # Flask server, Dash classic dashboard, /health
├── orbit/
│   ├── tle_fetcher.py         # CelesTrak groups, caching, TLE parsing
│   ├── tle_loader.py          # TLE → SGP4 wrapper
│   ├── propagator.py          # vectorized SGP4 (positions + velocities)
│   ├── groundtrack.py         # TEME → ITRS → lat/lon/height
│   ├── predict_collision.py   # interpolated + refined closest approach
│   ├── avoidance.py           # response guidance
│   └── optimizer.py           # linearized Δv estimate
├── frontend/                  # Vite + React + TypeScript + react-three-fiber
│   ├── src/components/        # Globe, GroundMap, Timeline, panels, chart
│   └── public/textures/       # Earth textures
├── tests/                     # unittest suite (engine, API, app smoke)
├── Dockerfile                 # multi-stage: builds the console, then Python
└── main.py
```

## Run locally

Requirements: Python 3.12 and Node.js 20+.

```bash
# 1. Python backend
python3.12 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# 2. Build the web console once
cd frontend && npm install && npm run build && cd ..

# 3. Start the server
python main.py
```

Open `http://127.0.0.1:8050` for the console or `http://127.0.0.1:8050/classic/` for the Dash dashboard. Press `Ctrl+C` to stop.

**Frontend development with hot reload:** keep `python main.py` running, then in another terminal run `cd frontend && npm run dev` and open `http://localhost:5173`. API calls are proxied to port 8050.

**Production-style run:**

```bash
gunicorn dashboard.app:server --bind 0.0.0.0:8050 --workers 1 --threads 4 --timeout 120
```

## API

| Endpoint | Description |
|---|---|
| `GET /api/meta` | Available CelesTrak groups, parameter limits, disclaimer |
| `GET /api/scenario?group=stations&satellites=10&hours=6&threshold=50` | Propagate and screen a CelesTrak group (`group=offline` uses the bundled TLEs) |
| `POST /api/scenario` `{"tle_text": "...", "hours": 6, "threshold": 50}` | Screen pasted TLEs (2- or 3-line format) |
| `GET /health` | Health check |

A scenario contains the per-object tracks (TEME, lat/lon/alt, speed), orbital elements, every screened pair (miss distance, TCA, relative speed, score, docked flag, range series for the closest pairs) and the decision-layer output for flagged events.

## Tests

```bash
TLE_OFFLINE=1 python -m unittest discover -s tests -v
cd frontend && npm run lint && npm run build
```

GitHub Actions (`.github/workflows/ci.yml`) runs both on every push.

## Configuration

| Variable | Default | Purpose |
|---|---:|---|
| `PORT` | `8050` locally | Web server port; Railway/Render inject their own |
| `TLE_GROUP` | `stations` (console), `weather` (classic) | Default CelesTrak group |
| `TLE_OFFLINE` | `0` | `1` = never call CelesTrak; use the bundled sample TLEs |
| `COLLISION_THRESHOLD_KM` | `50` | Classic dashboard screening threshold |
| `PROPAGATION_STEPS` | `60` | Classic dashboard samples per window |
| `SATELLITE_LIMIT` | `5` | Classic dashboard object count (2–15) |

## Deploy

The `Dockerfile` is multi-stage: it builds the React console with Node, then copies it into the Python image, so no extra build step is needed.

- **Vercel:** `Dockerfile.vercel` is the same image listening on port 80. Vercel detects it and runs the container as a function (scale-to-zero, so the first request after ~5 idle minutes is a cold start). Deploy with `vercel deploy --prod`, or link the project to this GitHub repo for deploys on every push. This is how the live demo is hosted.
- **Railway:** New Project → Deploy from GitHub repo → select this repo. Railway detects the Dockerfile. Set the health-check path to `/health` and generate a domain.
- **Render:** `render.yaml` uses the Docker runtime with `/health` as the health check.

## Scientific notes

- TLEs are propagated with SGP4, the model they are fitted for; positions are in the TEME frame.
- Ground tracks use Astropy's TEME → ITRS transformation. The 3D Earth is rotated by GMST (IAU-82, the angle TEME is tied to), and the sun direction uses a low-precision solar ephemeris. Both are for display only.
- Closest approach is found on a 30 s grid and then refined by direct SGP4 re-propagation at 1 s. A unit test checks that the refined TCA has near-zero range rate and that no denser sample beats it.
- Docked/formation detection: the range stays inside the threshold for the whole window and the median relative speed is below 0.05 km/s.
- The risk score is a prioritisation score, not a probability. The Δv is a linearized screening estimate, not an executable maneuver.
- TLE accuracy degrades with age. The console warns when an element set is more than 14 days from the window start, and pasted TLEs older than 3 days start the window at their own epoch.

## Future upgrades

Covariance-aware Pc, CDM ingestion, higher-fidelity force models, maneuver re-propagation, persistent alert history, authentication and a validated ML model trained on real conjunction outcomes.

## Credits

Earth textures (NASA Blue Marble / Black Marble derivatives) come from the [three-globe](https://github.com/vasturiano/three-globe) examples. Orbital data comes from [CelesTrak](https://celestrak.org).
