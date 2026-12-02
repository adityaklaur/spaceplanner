import type { Meta, Query, Scenario } from "./types";

async function asJson<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

export async function fetchMeta(): Promise<Meta> {
  return asJson<Meta>(await fetch("/api/meta"));
}

export async function fetchScenario(q: Query, signal?: AbortSignal): Promise<Scenario> {
  if (q.tleText) {
    return asJson<Scenario>(
      await fetch("/api/scenario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tle_text: q.tleText, hours: q.hours, threshold: q.threshold }),
        signal,
      }),
    );
  }
  const params = new URLSearchParams({
    group: q.group,
    satellites: String(q.satellites),
    hours: String(q.hours),
    threshold: String(q.threshold),
  });
  return asJson<Scenario>(await fetch(`/api/scenario?${params}`, { signal }));
}
