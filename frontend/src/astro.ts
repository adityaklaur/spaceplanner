import type { Satellite } from "./types";

const DEG = Math.PI / 180;
/** Scene units: 1 unit = 1000 km. */
export const KM = 1 / 1000;
export const EARTH_RADIUS_KM = 6371;

/** Greenwich mean sidereal time (IAU 1982, the angle SGP4/TEME is tied to), radians. */
export function gmst(jdUt1: number): number {
  const t = (jdUt1 - 2451545.0) / 36525.0;
  let sec =
    67310.54841 + (876600 * 3600 + 8640184.812866) * t + 0.093104 * t * t - 6.2e-6 * t * t * t;
  sec = ((sec % 86400) + 86400) % 86400;
  return (sec / 240) * DEG;
}

/** Low-precision solar direction (unit vector, equatorial-of-date ≈ TEME). */
export function sunDirection(jd: number): [number, number, number] {
  const n = jd - 2451545.0;
  const L = (280.46 + 0.9856474 * n) * DEG;
  const g = (357.528 + 0.9856003 * n) * DEG;
  const lambda = L + (1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * DEG;
  const eps = (23.439 - 0.0000004 * n) * DEG;
  return [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)];
}

/** Sub-solar point (lat, lon in degrees) — used for the 2D terminator. */
export function subSolarPoint(jd: number): { lat: number; lon: number } {
  const [x, y, z] = sunDirection(jd);
  const dec = Math.asin(z);
  const ra = Math.atan2(y, x);
  let lon = (ra - gmst(jd)) / DEG;
  lon = ((((lon + 180) % 360) + 360) % 360) - 180;
  return { lat: dec / DEG, lon };
}

/** TEME (km) → three.js world (y-up), scaled. */
export function temeToWorld(x: number, y: number, z: number): [number, number, number] {
  return [x * KM, z * KM, -y * KM];
}

/** Fractional sample index for a sim time. */
export function sampleIndex(times: number[], t: number): number {
  if (times.length < 2) return 0;
  const step = times[1] - times[0];
  return Math.max(0, Math.min(times.length - 1, t / step));
}

function lerp(a: number | null | undefined, b: number | null | undefined, f: number): number | null {
  if (a == null || b == null) return a ?? b ?? null;
  return a + (b - a) * f;
}

/** Interpolated TEME position (km) at fractional index. */
export function positionAt(sat: Satellite, fi: number): [number, number, number] | null {
  const tr = sat.track;
  if (!tr) return null;
  const n = tr.teme.length / 3;
  const i = Math.min(Math.floor(fi), n - 1);
  const j = Math.min(i + 1, n - 1);
  const f = fi - i;
  const out: number[] = [];
  for (let k = 0; k < 3; k++) {
    const v = lerp(tr.teme[i * 3 + k], tr.teme[j * 3 + k], f);
    if (v == null) return null;
    out.push(v);
  }
  return out as [number, number, number];
}

export function scalarAt(arr: (number | null)[] | undefined, fi: number): number | null {
  if (!arr || !arr.length) return null;
  const i = Math.min(Math.floor(fi), arr.length - 1);
  const j = Math.min(i + 1, arr.length - 1);
  return lerp(arr[i], arr[j], fi - i);
}

/** Longitude interpolation that respects the ±180° seam. */
export function lonAt(arr: (number | null)[] | undefined, fi: number): number | null {
  if (!arr || !arr.length) return null;
  const i = Math.min(Math.floor(fi), arr.length - 1);
  const j = Math.min(i + 1, arr.length - 1);
  const a = arr[i];
  const b = arr[j];
  if (a == null || b == null) return a ?? b ?? null;
  let d = b - a;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  let v = a + d * (fi - i);
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m) return `${m}m ${String(sec).padStart(2, "0")}s`;
  return `${sec}s`;
}

export function formatKm(km: number): string {
  if (km < 1) return `${(km * 1000).toFixed(0)} m`;
  if (km < 100) return `${km.toFixed(2)} km`;
  return `${Math.round(km).toLocaleString()} km`;
}

export function utcAt(epochJd: number, t: number): Date {
  return new Date((epochJd - 2440587.5) * 86400000 + t * 1000);
}

export function formatUtc(d: Date, withDate = true): string {
  const iso = d.toISOString();
  return withDate ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : `${iso.slice(11, 19)} UTC`;
}
