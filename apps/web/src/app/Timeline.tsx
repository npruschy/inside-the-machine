// The execution timeline: a canvas with the markers of the whole recording (so a trace of millions of
// instructions is a few hundred buckets, never DOM elements), and a real range input over it for pointer and
// keyboard scrubbing. Markers use different shapes as well as colours.
import { SEMANTIC } from "@itm/ui-kit";
import { useEffect, useRef, useState } from "react";
import { useController } from "./context";
import { useApp } from "./store";

const H = 20;

/** Where `step` sits on the bar, as a percentage (the bar spans the whole recording). */
const pct = (step: number, frontier: number) => (frontier <= 0 ? 0 : Math.min(100, Math.max(0, (step / frontier) * 100)));

export function Timeline() {
  const controller = useController();
  const view = useApp((s) => s.view);
  const timeline = useApp((s) => s.timeline);
  const mark = useApp((s) => s.mark);
  const startStep = useApp((s) => s.program?.startStep ?? 0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const frontier = view?.frontier ?? 0;

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => {
      const w = c.clientWidth, dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.floor(w * dpr)); c.height = H * dpr;
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, H);
      if (!view || frontier <= 0 || !timeline) return;
      const n = timeline.calls.length, bw = Math.max(1, w / n);
      const at = (i: number) => (i / n) * w + bw / 2;
      // Calls point up and returns point down, side by side in the same strip.
      timeline.calls.forEach((v, i) => { if (v) { g.fillStyle = SEMANTIC.stack.color; g.beginPath(); g.moveTo(at(i), 1); g.lineTo(at(i) - 3.5, 9); g.lineTo(at(i) + 3.5, 9); g.fill(); } });
      timeline.returns.forEach((v, i) => { if (v) { g.fillStyle = SEMANTIC.stack.color; g.beginPath(); g.moveTo(at(i), 19); g.lineTo(at(i) - 3.5, 11); g.lineTo(at(i) + 3.5, 11); g.fill(); } });
      timeline.syscalls.forEach((v, i) => { if (v) { g.fillStyle = SEMANTIC.read.color; g.save(); g.translate(at(i), 10); g.rotate(Math.PI / 4); g.fillRect(-3, -3, 6, 6); g.restore(); } });
      timeline.traps.forEach((v, i) => { if (v) { g.strokeStyle = SEMANTIC.error.color; g.lineWidth = 2.5; g.beginPath(); g.moveTo(at(i) - 4, 6); g.lineTo(at(i) + 4, 14); g.moveTo(at(i) + 4, 6); g.lineTo(at(i) - 4, 14); g.stroke(); } });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [view, frontier, timeline]);

  if (!view) return null;
  const sum = (v: number[] | undefined) => (v ?? []).reduce((a, b) => a + b, 0);
  const text = `Timeline: ${frontier} instructions recorded, ${sum(timeline?.calls)} calls, ${sum(timeline?.returns)} returns, ${sum(timeline?.syscalls)} system calls, ${sum(timeline?.traps)} errors. Current step ${view.step}.`;
  const now = pct(view.step, frontier);
  const onMove = (e: React.PointerEvent) => {
    const r = wrap.current?.getBoundingClientRect();
    if (r && r.width > 0 && frontier > 0) setHover(Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * frontier));
  };
  return (
    <div className="timeline-wrap" ref={wrap} data-testid="timeline" onPointerMove={onMove} onPointerLeave={() => setHover(null)}
      title="▲ call · ▼ return · ◆ system call · ✕ error · yellow marker: current step · orange marker: your mark · flag: first line of your code">
      <canvas ref={canvas} className="timeline-canvas" aria-hidden="true" height={H} />
      <div className="tl-rail" aria-hidden="true">
        <i className="tl-fill" style={{ width: `${now}%` }} />
        {startStep > 0 && <i className="tl-start" style={{ left: `${pct(startStep, frontier)}%` }} />}
        {mark !== null && <i className="tl-mark" style={{ left: `${pct(mark, frontier)}%` }} />}
        {hover !== null && <i className="tl-ghost" style={{ left: `${pct(hover, frontier)}%` }} />}
        <i className="tl-knob" style={{ left: `${now}%` }} />
      </div>
      <div className="tl-labels" aria-hidden="true">
        <span style={{ visibility: now < 9 ? "hidden" : "visible" }}>0</span>
        <b className="tl-now" style={{ left: `${Math.min(96, Math.max(4, now))}%` }}>step {view.step}</b>
        {hover !== null && hover !== view.step && <em className="tl-hover" style={{ left: `${Math.min(96, Math.max(4, pct(hover, frontier)))}%` }}>go to {hover}</em>}
        <span style={{ visibility: now > 88 ? "hidden" : "visible" }}>{frontier}{view.finished ? "" : "+"}</span>
      </div>
      <input type="range" className="timeline-range" min={0} max={frontier} value={view.step} disabled={frontier === 0}
        onChange={(e) => void controller.goTo(Number(e.target.value))} aria-label="Execution timeline" aria-valuetext={`step ${view.step} of ${frontier}`} />
      <span className="sr-only" aria-live="off">{text}</span>
    </div>
  );
}
