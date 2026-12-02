import { useEffect, useState } from "react";

/**
 * Simulation clock shared by the 3D globe, the 2D map and the UI.
 * The render loops read `clock.t` directly every frame; React components
 * subscribe through `useClockTick` at a low rate to avoid re-rendering at 60 fps.
 */
export const clock = {
  t: 0, // seconds from scenario epoch
  duration: 1,
  playing: true,
  speed: 60,
};

type Listener = () => void;
const listeners = new Set<Listener>();

export function setClock(patch: Partial<typeof clock>) {
  Object.assign(clock, patch);
  if (clock.t > clock.duration) clock.t = clock.duration;
  if (clock.t < 0) clock.t = 0;
  listeners.forEach((l) => l());
}

let last = performance.now();
function loop(now: number) {
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  if (clock.playing && clock.duration > 0) {
    clock.t += dt * clock.speed;
    if (clock.t > clock.duration) clock.t = 0; // loop the screening window
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// Low-frequency notifications for React readouts.
setInterval(() => {
  if (clock.playing) listeners.forEach((l) => l());
}, 125);

/** Re-render the calling component ~8×/s while playing (and on seeks). */
export function useClockTick(): number {
  const [, set] = useState(0);
  useEffect(() => {
    const l = () => set((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return clock.t;
}

export const PALETTE = [
  "#5ee6ff", "#ff6bcb", "#7dff9b", "#ffb547", "#a78bff", "#ff7a6b",
  "#4dd4ac", "#f5e663", "#6ba8ff", "#ff9de2", "#b4f461", "#ffcf8a",
  "#8ef0ff", "#d59bff", "#ff8f8f", "#9cffd6", "#ffd36b", "#7f9cff",
  "#ff6b9d", "#c6ff7a", "#6bfff0", "#ffa76b", "#e3a6ff", "#a6c8ff",
];

export const satColor = (i: number) => PALETTE[i % PALETTE.length];

export const RISK_COLOR: Record<string, string> = {
  CRITICAL: "#ff4d6d",
  HIGH: "#ff8a4c",
  MODERATE: "#ffc94d",
  LOW: "#5ee6ff",
};

export const DECISION_COLOR: Record<string, string> = {
  ESCALATE: "#ff4d6d",
  PREPARE: "#ff8a4c",
  MONITOR: "#ffc94d",
  WATCH: "#5ee6ff",
};
