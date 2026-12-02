import { useEffect, useRef } from "react";
import { lonAt, sampleIndex, scalarAt, subSolarPoint } from "../astro";
import { clock, satColor } from "../clock";
import type { Pair, Scenario } from "../types";

const DEG = Math.PI / 180;

interface NightLayer {
  t: number;
  epoch: number;
  mask: HTMLCanvasElement;
  lights: HTMLCanvasElement | null;
}

const MW = 360;
const MH = 180;

/** Per-pixel solar elevation → darkness mask, plus city lights clipped to it. */
function buildNight(layer: NightLayer, sun: { lat: number; lon: number }, lightsImg: HTMLImageElement | null) {
  const mask = layer.mask;
  mask.width = MW;
  mask.height = MH;
  const g = mask.getContext("2d")!;
  const data = g.createImageData(MW, MH);
  const sd = Math.sin(sun.lat * DEG);
  const cd = Math.cos(sun.lat * DEG);
  for (let y = 0; y < MH; y++) {
    const lat = (90 - (y + 0.5)) * DEG;
    const sl = Math.sin(lat);
    const cl = Math.cos(lat);
    for (let x = 0; x < MW; x++) {
      const lon = -180 + x + 0.5;
      const sinEl = sl * sd + cl * cd * Math.cos((lon - sun.lon) * DEG);
      // 0 in daylight → 1 below about −8° solar elevation
      const k = Math.min(1, Math.max(0, (0.06 - sinEl) / 0.2));
      const a = k * k * (3 - 2 * k);
      const o = (y * MW + x) * 4;
      data.data[o] = 1;
      data.data[o + 1] = 4;
      data.data[o + 2] = 16;
      data.data[o + 3] = Math.round(a * 0.8 * 255);
    }
  }
  g.putImageData(data, 0, 0);

  if (lightsImg?.complete && lightsImg.naturalWidth) {
    const lc = layer.lights ?? document.createElement("canvas");
    lc.width = 1024;
    lc.height = 512;
    const lg = lc.getContext("2d")!;
    lg.globalCompositeOperation = "source-over";
    lg.clearRect(0, 0, lc.width, lc.height);
    lg.drawImage(lightsImg, 0, 0, lc.width, lc.height);
    lg.globalCompositeOperation = "destination-in";
    lg.drawImage(mask, 0, 0, lc.width, lc.height);
    lg.globalCompositeOperation = "source-over";
    layer.lights = lc;
  }
}

interface Props {
  scenario: Scenario;
  selectedSat: number | null;
  selectedPair: Pair | null;
  onSelectSat: (i: number | null) => void;
}

/** Equirectangular ground-track map with live terminator, trails and markers. */
export default function GroundMap({ scenario, selectedSat, selectedPair, onSelectSat }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const lightsImg = useRef<HTMLImageElement | null>(null);
  const nightLayer = useRef<NightLayer>({
    t: -1e9,
    epoch: 0,
    mask: document.createElement("canvas"),
    lights: null,
  });
  const hits = useRef<{ i: number; x: number; y: number }[]>([]);
  const props = useRef({ scenario, selectedSat, selectedPair });
  props.current = { scenario, selectedSat, selectedPair };

  useEffect(() => {
    const im = new Image();
    im.src = "/textures/earth-blue-marble.jpg";
    img.current = im;
    const li = new Image();
    li.src = "/textures/earth-night.jpg";
    lightsImg.current = li;
  }, []);

  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const cv = canvas.current;
      const box = wrap.current;
      if (!cv || !box) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      // Keep a 2:1 map that fits the container.
      let w = box.clientWidth;
      let h = w / 2;
      if (h > box.clientHeight) {
        h = box.clientHeight;
        w = h * 2;
      }
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
        cv.style.width = `${w}px`;
        cv.style.height = `${h}px`;
      }
      const g = cv.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { scenario: sc, selectedSat: ss, selectedPair: sp } = props.current;
      const X = (lon: number) => ((lon + 180) / 360) * w;
      const Y = (lat: number) => ((90 - lat) / 180) * h;

      // Base map
      g.fillStyle = "#02060f";
      g.fillRect(0, 0, w, h);
      if (img.current?.complete && img.current.naturalWidth) {
        g.globalAlpha = 0.9;
        g.drawImage(img.current, 0, 0, w, h);
        g.globalAlpha = 1;
      }

      // Night side: soft twilight mask + city lights (recomputed every ~2 sim-minutes).
      const jd = sc.epoch_jd + clock.t / 86400;
      const sun = subSolarPoint(jd);
      const night = nightLayer.current;
      if (Math.abs(night.t - clock.t) > 120 || night.epoch !== sc.epoch_jd || !night.lights) {
        buildNight(night, sun, lightsImg.current);
        night.t = clock.t;
        night.epoch = sc.epoch_jd;
      }
      g.imageSmoothingEnabled = true;
      g.drawImage(night.mask, 0, 0, w, h);
      if (night.lights) {
        g.globalCompositeOperation = "lighter";
        g.globalAlpha = 0.85;
        g.drawImage(night.lights, 0, 0, w, h);
        g.globalAlpha = 1;
        g.globalCompositeOperation = "source-over";
      }

      // Graticule
      g.strokeStyle = "rgba(140,190,255,0.09)";
      g.lineWidth = 1;
      g.beginPath();
      for (let lon = -150; lon <= 150; lon += 30) {
        g.moveTo(X(lon), 0);
        g.lineTo(X(lon), h);
      }
      for (let lat = -60; lat <= 60; lat += 30) {
        g.moveTo(0, Y(lat));
        g.lineTo(w, Y(lat));
      }
      g.stroke();
      g.strokeStyle = "rgba(140,190,255,0.22)";
      g.beginPath();
      g.moveTo(0, Y(0));
      g.lineTo(w, Y(0));
      g.stroke();

      // Sub-solar point
      g.fillStyle = "rgba(255,214,107,0.9)";
      g.shadowColor = "#ffd66b";
      g.shadowBlur = 14;
      g.beginPath();
      g.arc(X(sun.lon), Y(sun.lat), 4, 0, Math.PI * 2);
      g.fill();
      g.shadowBlur = 0;

      const focus = new Set<number>();
      if (ss != null) focus.add(ss);
      if (sp) {
        focus.add(sp.a);
        focus.add(sp.b);
      }
      const fi = sampleIndex(sc.times_s, clock.t);
      const now = Math.floor(fi);
      const marks: { i: number; x: number; y: number }[] = [];
      const labels: { x: number; y: number; name: string; extra: number }[] = [];

      sc.satellites.forEach((s) => {
        const tr = s.track;
        if (!tr) return;
        const col = satColor(s.index);
        const dim = focus.size > 0 && !focus.has(s.index);
        // Track: faint full window, bright trail behind the object.
        const drawSpan = (from: number, to: number, alpha: number, width: number) => {
          g.strokeStyle = col;
          g.globalAlpha = alpha;
          g.lineWidth = width;
          g.beginPath();
          let pen = false;
          for (let k = from; k <= to; k++) {
            const la = tr.lat[k], lo = tr.lon[k];
            if (la == null || lo == null) {
              pen = false;
              continue;
            }
            const prev = k > from ? tr.lon[k - 1] : null;
            if (!pen || (prev != null && Math.abs(lo - prev) > 180)) g.moveTo(X(lo), Y(la));
            else g.lineTo(X(lo), Y(la));
            pen = true;
          }
          g.stroke();
          g.globalAlpha = 1;
        };
        drawSpan(0, tr.lat.length - 1, dim ? 0.08 : 0.28, 1);
        const trailFrom = Math.max(0, now - Math.round(1500 / (sc.times_s[1] - sc.times_s[0] || 60)));
        drawSpan(trailFrom, now, dim ? 0.2 : 0.95, focus.has(s.index) ? 2.4 : 1.8);

        const la = scalarAt(tr.lat, fi);
        const lo = lonAt(tr.lon, fi);
        if (la == null || lo == null) return;
        const x = X(lo), y = Y(la);
        marks.push({ i: s.index, x, y });
        g.globalAlpha = dim ? 0.4 : 1;
        g.shadowColor = col;
        g.shadowBlur = focus.has(s.index) ? 18 : 10;
        g.fillStyle = col;
        g.beginPath();
        g.arc(x, y, focus.has(s.index) ? 5 : 3.6, 0, Math.PI * 2);
        g.fill();
        g.shadowBlur = 0;
        g.strokeStyle = "rgba(255,255,255,0.9)";
        g.lineWidth = 1.2;
        g.stroke();
        if (!dim && (focus.size === 0 ? w > 640 : focus.has(s.index))) {
          const near = labels.find((l) => Math.hypot(l.x - x, l.y - y) < 12);
          if (near) near.extra += 1;
          else labels.push({ x, y, name: s.name, extra: 0 });
        }
        g.globalAlpha = 1;
      });

      g.font = "600 11px 'Space Grotesk', system-ui, sans-serif";
      g.fillStyle = "rgba(235,245,255,0.92)";
      for (const l of labels) g.fillText(l.extra ? `${l.name} +${l.extra}` : l.name, l.x + 8, l.y - 6);

      // Selected pair: connect current sub-points (shortest way across seam).
      if (sp) {
        const A = marks.find((m) => m.i === sp.a);
        const B = marks.find((m) => m.i === sp.b);
        if (A && B && Math.abs(A.x - B.x) < w / 2) {
          g.setLineDash([5, 5]);
          g.strokeStyle = sp.flagged ? "#ff4d6d" : "rgba(255,255,255,0.7)";
          g.lineWidth = 1.4;
          g.beginPath();
          g.moveTo(A.x, A.y);
          g.lineTo(B.x, B.y);
          g.stroke();
          g.setLineDash([]);
        }
      }
      hits.current = marks;
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    let best: number | null = null;
    let bd = 14;
    for (const m of hits.current) {
      const d = Math.hypot(m.x - x, m.y - y);
      if (d < bd) {
        bd = d;
        best = m.i;
      }
    }
    onSelectSat(best);
  };

  return (
    <div ref={wrap} className="ground-map">
      <canvas ref={canvas} onClick={onClick} aria-label="Ground track map" />
    </div>
  );
}
