import os
import unittest
from pathlib import Path

import numpy as np

os.environ["TLE_OFFLINE"] = "1"
os.environ.setdefault("SATELLITE_LIMIT", "3")
os.environ.setdefault("PROPAGATION_STEPS", "12")

from api.scenario import build_scenario  # noqa: E402
from orbit.predict_collision import (  # noqa: E402
    candidate_segments,
    is_co_located,
    refine_tca,
    screen_pair,
    segment_minima,
)
from orbit.propagator import propagate_states  # noqa: E402
from orbit.tle_fetcher import _parse_three_line_tles, parse_tle_text  # noqa: E402
from orbit.tle_loader import load_tle  # noqa: E402

SAMPLE = Path("orbit/sample_tles.txt").read_text(encoding="utf-8")
RECORDS = _parse_three_line_tles(SAMPLE, limit=3)


class RefinementTests(unittest.TestCase):
    def setUp(self):
        self.orbits = [load_tle(l1, l2) for _n, l1, l2 in RECORDS]
        self.start = self.orbits[0].epoch

    def test_vectorized_propagation_matches_shape_and_validity(self):
        t = np.arange(0, 600, 60.0)
        r, v, ok = propagate_states(self.orbits[0], self.start, t)
        self.assertEqual(r.shape, (10, 3))
        self.assertEqual(v.shape, (10, 3))
        self.assertTrue(ok.all())
        # LEO speed sanity check
        self.assertTrue(np.all((np.linalg.norm(v, axis=1) > 7.0) & (np.linalg.norm(v, axis=1) < 8.0)))

    def test_refined_tca_is_a_true_range_minimum(self):
        o1, o2 = self.orbits[0], self.orbits[2]
        dt = 120.0
        t = np.arange(0, 4 * 3600 + 1, dt)
        p1, _, _ = propagate_states(o1, self.start, t)
        p2, _, _ = propagate_states(o2, self.start, t)
        best = screen_pair(o1, o2, p1, p2, self.start, dt)
        self.assertIsNotNone(best)
        # Range rate vanishes at an interior minimum.
        self.assertLess(abs(best["range_rate_km_s"]), 0.05)
        # Densely re-sampled range around the TCA never beats the refined value
        # by more than the sub-second interpolation tolerance.
        tt = np.arange(best["time_to_closest_s"] - 30, best["time_to_closest_s"] + 30, 0.25)
        q1, _, _ = propagate_states(o1, self.start, tt)
        q2, _, _ = propagate_states(o2, self.start, tt)
        self.assertGreaterEqual(np.linalg.norm(q1 - q2, axis=1).min(), best["miss_distance_km"] - 0.05)

    def test_refine_tca_window(self):
        res = refine_tca(self.orbits[0], self.orbits[1], self.start, 0, 120)
        self.assertGreaterEqual(res["time_to_closest_s"], 0)
        self.assertLessEqual(res["time_to_closest_s"], 121)

    def test_segment_minima_handles_nan(self):
        rel = np.array([[1.0, 0, 0], [np.nan, 0, 0], [-1.0, 0, 0], [-3.0, 0, 0]])
        d, _f = segment_minima(rel)
        self.assertTrue(np.isinf(d[0]) and np.isinf(d[1]))
        self.assertAlmostEqual(d[2], 1.0)

    def test_candidate_segments_orders_local_minima(self):
        d = np.array([5.0, 3.0, 4.0, 1.0, 2.0, 0.5, 9.0])
        self.assertEqual(candidate_segments(d, 2), [5, 3])

    def test_co_located_detection(self):
        self.assertTrue(is_co_located([0.1, 0.2, 0.15], [0.001, 0.002, 0.001], 50))
        self.assertFalse(is_co_located([0.1, 900.0], [0.001, 0.002], 50))
        self.assertFalse(is_co_located([10.0, 12.0], [7.0, 7.1], 50))


class ScenarioTests(unittest.TestCase):
    def test_docked_objects_are_not_conjunctions(self):
        name, l1, l2 = RECORDS[0]
        sats = [(name, l1, l2), ("ISS MODULE", l1, l2), RECORDS[1]]
        sc = build_scenario(sats, "test", load_tle(l1, l2).epoch, hours=2, threshold_km=50)
        docked = [p for p in sc["pairs"] if p["co_located"]]
        self.assertEqual(len(docked), 1)
        self.assertFalse(docked[0]["flagged"])
        self.assertEqual(sc["summary"]["flagged"], 0)
        self.assertEqual(sc["summary"]["co_located"], 1)

    def test_large_threshold_flags_and_plans(self):
        start = load_tle(RECORDS[0][1], RECORDS[0][2]).epoch
        sc = build_scenario(RECORDS, "test", start, hours=4, threshold_km=1000)
        self.assertEqual(sc["summary"]["status"], "ALERT")
        alert = sc["alerts"][0]
        for key in ("priority", "decision", "estimated_delta_v_m_s", "tca"):
            self.assertIn(key, alert)
        sat = sc["satellites"][0]
        n = len(sc["times_s"])
        self.assertEqual(len(sat["track"]["teme"]), 3 * n)
        self.assertEqual(len(sat["track"]["lat"]), n)
        self.assertGreater(sat["track"]["alt_km"][0], 300)
        self.assertEqual(sat["elements"]["norad_id"], 25544)
        self.assertEqual(sat["elements"]["regime"], "LEO")


class ParseTests(unittest.TestCase):
    def test_parse_two_and_three_line_formats(self):
        _n, l1, l2 = RECORDS[0]
        _m, k1, k2 = RECORDS[1]
        text = f"0 ISS (ZARYA)\n{l1}\n{l2}\n\n{k1}\n{k2}\n"
        sats = parse_tle_text(text)
        self.assertEqual([s[0] for s in sats], ["ISS (ZARYA)", "NORAD 20580"])


class ApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from dashboard.app import server
        cls.client = server.test_client()

    def test_meta(self):
        r = self.client.get("/api/meta")
        self.assertEqual(r.status_code, 200)
        self.assertIn("groups", r.get_json())

    def test_group_scenario_offline(self):
        r = self.client.get("/api/scenario?group=stations&satellites=3&hours=2&threshold=50")
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertTrue(data["source"].startswith("Offline"))
        self.assertEqual(data["summary"]["pairs"], 3)

    def test_gzip_payload(self):
        r = self.client.get("/api/scenario?group=offline&satellites=3&hours=1",
                            headers={"Accept-Encoding": "gzip"})
        self.assertEqual(r.headers.get("Content-Encoding"), "gzip")

    def test_custom_tles(self):
        text = "\n".join("\n".join(rec) for rec in RECORDS)
        r = self.client.post("/api/scenario", json={"tle_text": text, "hours": 2, "threshold": 100})
        self.assertEqual(r.status_code, 200)
        data = r.get_json()
        self.assertEqual(data["summary"]["satellites"], 3)
        # Old elements start at their newest epoch, not years later.
        self.assertTrue(data["epoch"].startswith("2024-03"))

    def test_bad_requests(self):
        self.assertEqual(self.client.get("/api/scenario?group=nope").status_code, 400)
        self.assertEqual(self.client.get("/api/scenario?group=offline&hours=abc").status_code, 400)
        self.assertEqual(self.client.post("/api/scenario", json={"tle_text": "hello"}).status_code, 400)

    def test_spa_and_classic_routes(self):
        self.assertEqual(self.client.get("/").status_code, 200)
        self.assertEqual(self.client.get("/classic/").status_code, 200)
        self.assertEqual(self.client.get("/api/unknown").status_code, 404)


if __name__ == "__main__":
    unittest.main()
