import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { fetchMeta, fetchScenario } from "./api";
import { clock, setClock } from "./clock";
import ConjunctionPanel from "./components/ConjunctionPanel";
import GroundMap from "./components/GroundMap";
import SatellitePanel from "./components/SatellitePanel";
import Timeline from "./components/Timeline";
import TleModal from "./components/TleModal";
import TopBar from "./components/TopBar";
import type { Meta, Pair, Query, Scenario } from "./types";

const Globe = lazy(() => import("./components/Globe"));

const DEFAULT_QUERY: Query = { group: "stations", satellites: 10, hours: 6, threshold: 50 };

function readHash(): Partial<Query> {
  const p = new URLSearchParams(location.hash.slice(1));
  const q: Partial<Query> = {};
  if (p.get("group")) q.group = p.get("group")!;
  if (p.get("n")) q.satellites = Number(p.get("n"));
  if (p.get("h")) q.hours = Number(p.get("h"));
  if (p.get("km")) q.threshold = Number(p.get("km"));
  return q;
}

export default function App() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [query, setQuery] = useState<Query>({ ...DEFAULT_QUERY, ...readHash() });
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"globe" | "map">("globe");
  const [selectedSat, setSelectedSat] = useState<number | null>(null);
  const [selectedPair, setSelectedPair] = useState<Pair | null>(null);
  const [follow, setFollow] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [tleOpen, setTleOpen] = useState(false);
  const [panelsOpen, setPanelsOpen] = useState(true);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    fetchMeta()
      .then((m) => {
        setMeta(m);
        if (!readHash().group) setQuery((q) => ({ ...q, group: m.default_group }));
      })
      .catch(() => undefined);
  }, []);

  // Load the scenario whenever the query changes.
  useEffect(() => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setLoading(true);
    setError(null);
    fetchScenario(query, ctrl.signal)
      .then((sc) => {
        const sameObjects =
          scenario && sc.satellites.map((s) => s.name).join("|") === scenario.satellites.map((s) => s.name).join("|");
        setScenario(sc);
        setClock({ duration: sc.hours * 3600, t: sameObjects ? clock.t : 0 });
        if (!sameObjects) {
          setSelectedSat(null);
          setSelectedPair(null);
          setFollow(false);
        } else if (selectedPair) {
          setSelectedPair(sc.pairs.find((p) => p.a === selectedPair.a && p.b === selectedPair.b) ?? null);
        }
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setError(e.message);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false);
      });
    if (!query.tleText) {
      history.replaceState(null, "", `#group=${query.group}&n=${query.satellites}&h=${query.hours}&km=${query.threshold}`);
    }
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const updateQuery = useCallback((q: Partial<Query>) => setQuery((prev) => ({ ...prev, ...q })), []);

  const selectSat = useCallback((i: number | null) => {
    setSelectedSat(i);
    if (i == null) setFollow(false);
  }, []);

  // Keyboard: space = play/pause, ←/→ = ±1 min, Esc = clear selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setClock({ playing: !clock.playing });
      } else if (e.key === "ArrowRight") setClock({ t: clock.t + 60 });
      else if (e.key === "ArrowLeft") setClock({ t: clock.t - 60 });
      else if (e.key === "Escape") {
        setSelectedSat(null);
        setSelectedPair(null);
        setFollow(false);
      } else if (e.key.toLowerCase() === "l") setShowLabels((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className={`app${panelsOpen ? "" : " panels-hidden"}`}>
      <div className="space-bg" aria-hidden />
      <TopBar
        meta={meta}
        query={query}
        scenario={scenario}
        loading={loading}
        view={view}
        onView={setView}
        onQuery={updateQuery}
        onCustom={() => setTleOpen(true)}
      />

      <main className="stage">
        {scenario && view === "globe" && (
          <Suspense fallback={<div className="stage-loading"><div className="orbit-loader" /></div>}>
            <Globe
              scenario={scenario}
              selectedSat={selectedSat}
              selectedPair={selectedPair}
              follow={follow}
              showLabels={showLabels}
              onSelectSat={selectSat}
            />
          </Suspense>
        )}
        {scenario && view === "map" && (
          <GroundMap scenario={scenario} selectedSat={selectedSat} selectedPair={selectedPair} onSelectSat={selectSat} />
        )}

        {loading && (
          <div className={`stage-loading${scenario ? " soft" : ""}`}>
            <div className="orbit-loader" />
            <div className="loading-text">Propagating orbits with SGP4…</div>
          </div>
        )}
        {error && (
          <div className="error-toast glass" role="alert">
            <b>Could not load the scenario.</b> {error}
            <button className="btn ghost" onClick={() => updateQuery({})}>Retry</button>
          </div>
        )}

        {scenario && (
          <>
            <SatellitePanel
              scenario={scenario}
              selected={selectedSat}
              follow={follow}
              onSelect={selectSat}
              onFollow={setFollow}
            />
            <ConjunctionPanel scenario={scenario} selected={selectedPair} onSelect={setSelectedPair} />
            <div className="stage-tools">
              <button className="chip-btn" onClick={() => setPanelsOpen((v) => !v)} title="Show or hide side panels">
                {panelsOpen ? "Hide panels" : "Show panels"}
              </button>
              {view === "globe" && (
                <button className={`chip-btn${showLabels ? " on" : ""}`} onClick={() => setShowLabels((v) => !v)} title="Toggle labels (L)">
                  Labels
                </button>
              )}
            </div>
            {scenario.warnings.length > 0 && (
              <div className="warnings">
                {scenario.warnings.map((w) => (
                  <div key={w}>{w}</div>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      {scenario && <Timeline scenario={scenario} selectedPair={selectedPair} onSelectPair={setSelectedPair} />}

      <footer className="disclaimer">
        Educational screening estimates from public TLEs (SGP4). Not an operational probability of collision.{" "}
        <a href="/classic/">Classic dashboard</a>
      </footer>

      <TleModal
        open={tleOpen}
        initial={query.tleText}
        onClose={() => setTleOpen(false)}
        onSubmit={(text) => {
          setTleOpen(false);
          updateQuery({ tleText: text });
        }}
      />
    </div>
  );
}
