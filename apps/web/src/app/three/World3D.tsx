import { isEditing, shortcutBlocked } from "../shortcuts-target";
// The 3D world (lazy-loaded: the 2D interface never downloads three.js). It renders on demand, animates only
// what the datapath model reports for the executed instruction, and never changes the emulator's state.
import { datapathEvents } from "@itm/datapath-model";
import { AREA_ORIGIN, UNIT_NAME, UNIT_POS, UNIT_SIZE, aggregate, isAnimated, forbiddenAt, hex32, memoryScene, registerCell, planStep, tileOf, valueChanges, type Activity } from "@itm/viz";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { View } from "../../emulation-service";
import { useController } from "../context";
import { CpuDatasheet } from "../CpuInfo";
import { Terms } from "../Glossary";
import { Icon } from "../Icon";
import { Inspector } from "./Inspector";
import { parseAddress } from "../panels/address";
import { writePrefs } from "../prefs";
import { useApp, type CameraPreset } from "../store";
import { CameraRig, PRESETS } from "./CameraRig";
import { animationLog } from "./animation-log";
import { disposeLabels } from "./Label";
import { disposeProcedural } from "./procedural";
import { disposeShapes } from "./shapes";
import { Scene, type Playback } from "./Scene";
import { PARTS, UNIT_ROLE } from "./unit-info";
import { StagesPanel } from "./StagesPanel";
import { STAGE_LABEL, STAGE_MS, walkLength, walkPlan } from "./walk";

/** Duration of one instruction's animation per speed (Slow, Normal, Fast, Maximum). */
const STEP_MS = [2400, 1200, 450, 0];
/** Most instructions aggregated after a jump (the caption says when there were more). */
const MAX_AGGREGATE = 5000;


function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return gl !== null;
  } catch { return false; }
}

function usePrefersReducedMotion(): boolean {
  const q = useMemo(() => window.matchMedia("(prefers-reduced-motion: reduce)"), []);
  const [v, setV] = useState(q.matches);
  useEffect(() => { const f = () => setV(q.matches); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, [q]);
  return v;
}

/** Frames actually rendered per second (the scene renders on demand) and live GPU resources, written to the container for tests. */
function FpsProbe({ target, high }: { target: React.RefObject<HTMLDivElement | null>; high: boolean }) {
  const frames = useRef<number[]>([]);
  const gl = useThree((s) => s.gl);
  // CPU time of one frame (scene update + draw submission), averaged over the last second.
  const t0 = useRef(0), costs = useRef<number[]>([]);
  useFrame(() => { t0.current = performance.now(); }, -1000);
  useFrame(({ scene, camera }) => {
    if (!high) gl.render(scene, camera); // Positive frame priority takes over Fiber's automatic render.
    const c = costs.current;
    c.push(performance.now() - t0.current);
    if (c.length > 60) c.shift();
    if (target.current) target.current.dataset["frameMs"] = (c.reduce((a, b) => a + b, 0) / c.length).toFixed(1);
  }, 1000);
  useFrame(() => {
    const now = performance.now();
    frames.current.push(now);
    while (frames.current.length && now - frames.current[0]! > 1000) frames.current.shift();
    if (target.current) {
      target.current.dataset["fps"] = String(frames.current.length);
      // GPU resources alive, to catch leaks (geometries, textures) in the tests.
      target.current.dataset["gpuGeometries"] = String(gl.info.memory.geometries);
      target.current.dataset["gpuTextures"] = String(gl.info.memory.textures);
      target.current.dataset["draws"] = String(gl.info.render.calls);
      target.current.dataset["triangles"] = String(gl.info.render.triangles);
    }
  });
  return null;
}

/**
 * Reports a real loss of the WebGL context. The listener is removed when the canvas unmounts, before the
 * renderer releases its context on purpose (quality change, retry), so that release is never reported.
 */
function ContextLossWatcher({ onLost, onReady }: { onLost: () => void; onReady: (ready: boolean) => void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const f = (e: Event) => { e.preventDefault(); onLost(); };
    el.addEventListener("webglcontextlost", f);
    // The canvas exists a few frames before this effect runs: a loss in between is caught here.
    if (gl.getContext().isContextLost()) onLost();
    onReady(true);
    return () => { onReady(false); el.removeEventListener("webglcontextlost", f); };
  }, [gl, onLost, onReady]);
  return null;
}

/**
 * Writes where the datapath units and register cells are on the canvas (CSS pixels, relative to it), so that the
 * tests can click on 3D objects. It only updates the attribute when a position changed.
 */
function ProjectionProbe({ target }: { target: React.RefObject<HTMLDivElement | null> }) {
  const { camera, size } = useThree();
  const last = useRef("");
  useFrame(() => {
    camera.updateWorldMatrix(true, false);
    const v = new THREE.Vector3();
    const at = (x: number, y: number, z: number) => {
      v.set(x, y, z).project(camera);
      return [Math.round(((v.x + 1) / 2) * size.width), Math.round(((1 - v.y) / 2) * size.height)];
    };
    const out: Record<string, number[]> = {};
    for (const [u, p] of Object.entries(UNIT_POS)) out[u] = at(p.x, p.y + UNIT_SIZE.y, p.z);
    for (let i = 0; i < 32; i++) { const c = registerCell(i); out[`x${i}`] = at(c.x, c.y + 0.04, c.z); }
    const json = JSON.stringify(out);
    if (json !== last.current && target.current) { last.current = json; target.current.dataset["projection"] = json; }
  });
  return null;
}

/** Keeps the narrator card next to the unit that is working: projects the unit to the screen every frame. */
function CalloutProbe({ card, unit, point = null }: { card: React.RefObject<HTMLDivElement | null>; unit: string | null; point?: { x: number; y: number; z: number } | null }) {
  const { camera, size, invalidate } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useEffect(() => { invalidate(); }, [unit, point, invalidate]);
  useFrame(() => {
    const el = card.current, p = point ?? (unit ? UNIT_POS[unit as keyof typeof UNIT_POS] : null);
    if (!el || !p) return;
    v.set(p.x, p.y + (point ? 0 : UNIT_SIZE.y), p.z).project(camera);
    const x = ((v.x + 1) / 2) * size.width, y = ((1 - v.y) / 2) * size.height;
    const w = el.offsetWidth, h = el.offsetHeight, clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
    // Half the chip's depth on screen, so the card sits just clear of the chip it talks about (above, or below if no room).
    const probe = v.clone(); probe.set(p.x, p.y + (point ? 0 : UNIT_SIZE.y), p.z + (point ? 0 : UNIT_SIZE.z / 2)).project(camera);
    const half = Math.min(220, Math.max(14, Math.abs(((1 - probe.y) / 2) * size.height - y)));
    let top = y - half - h - 22, side = "above";
    if (top < 56) { top = y + half + 26; side = "below"; }
    const left = clamp(x - w / 2, 12, Math.max(12, size.width - w - 12));
    // Stay clear of the toolbar above and of the stages panel below.
    const reserve = (document.querySelector(".stages-panel")?.getBoundingClientRect().height ?? 0) + 22;
    const lowest = Math.max(56, size.height - h - Math.max(12, reserve));
    el.style.transform = `translate(${Math.round(left)}px, ${Math.round(clamp(top, 56, lowest))}px)`;
    el.style.setProperty("--tail-x", `${Math.round(clamp(x - left, 20, Math.max(20, w - 20)))}px`);
    el.dataset["side"] = side;
  });
  return null;
}

const areaPreset = (a: "program" | "heap" | "stack"): CameraPreset => (a === "program" ? "ram" : a);

/** The 3D world. In `tourOnly` mode it is just the machine and the components tour: no toolbar, no player, no panels. */
export default function World3D({ tourOnly = false }: { tourOnly?: boolean } = {}) {
  const controller = useController();
  const view = useApp((s) => s.view);
  const mode = useApp((s) => s.mode);
  const speed = useApp((s) => s.speed);
  const quality = useApp((s) => s.quality);
  const camera = useApp((s) => s.camera);
  const follow = useApp((s) => s.follow);
  const program = useApp((s) => s.program);
  const reducedMotion = usePrefersReducedMotion();
  const [webgl] = useState(hasWebGL);
  const [lost, setLost] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  /** The current canvas is mounted and watched (tests wait for it after the canvas is replaced). */
  const [ready, setReady] = useState(false);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [caption, setCaption] = useState("");
  const prev = useRef<View | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const canvasId = `${canvasKey}-${quality}`;

  const diff = useApp((s) => s.diff);
  const detailOpen = useApp((s) => s.detailOpen);
  const selection = useApp((s) => s.selection3d);
  // Choosing something in the scene opens its detail.
  useEffect(() => { if (selection) useApp.setState({ detailOpen: true }); }, [selection]);
  const [about, setAbout] = useState(false);
  const [goText, setGoText] = useState("");
  const [goNote, setGoNote] = useState("");
  const changed = useMemo(() => {
    const pages = new Set<number>();
    for (const m of diff?.memory ?? []) for (let a = m.addr >>> 12; a <= (m.addr + m.length - 1) >>> 12; a++) pages.add(a);
    return pages;
  }, [diff]);
  const memory = useMemo(() => (program && view ? memoryScene(program.bundle.memoryLayout.regions, view.state.brk, view.state.regs[2]!) : null), [program, view]);

  useEffect(() => () => { disposeLabels(); disposeProcedural(); disposeShapes(); }, []);

  // Decide what to show for the new position: one instruction forward is animated; anything else is a jump.
  useEffect(() => {
    const p = prev.current;
    prev.current = view;
    if (!view || tourOnly) { setPlayback(null); setActivity(null); return; }
    // One step back: show the restoration of the instruction that is being undone (the previous view's last one).
    const back = p !== null && view.step === p.step - 1 && p.previous !== null;
    const single = p !== null && view.step === p.step + 1;
    const last = back ? p.previous : view.previous;
    const events = last ? datapathEvents(last) : [];
    const animated = single || back;
    const stepMs = animated && !reducedMotion ? STEP_MS[speed] ?? 0 : 0;
    const st0 = useApp.getState();
    const narrating = st0.narrate && st0.workspace === "world" && single && !back && !reducedMotion && last !== null && walkLength(events, mode) > 0;
    if (narrating) useApp.setState({ walk: { step: view.step, index: 0 }, ...(st0.camera === "general" ? { camera: "cpu" as CameraPreset } : {}) });
    else if (st0.walk) useApp.setState({ walk: null, focusUnit: null, focusFrom: null, focusTo: null, focusTile: null });
    if (narrating) useApp.setState({ focusTile: null });
    const plan = narrating ? walkPlan(last!, events, mode, 0, STAGE_MS[speed] ?? 1100)
      : last ? planStep(last.step, events, last.control, { mode, stepMs, direction: back ? "backward" : "forward" }) : [];
    const start = performance.now();
    for (const a of plan) animationLog.push({ step: a.step, eventIndex: a.eventIndex, kind: a.kind, unit: a.unit, startMs: a.startMs });
    animationLog.splice(0, Math.max(0, animationLog.length - 200));
    setPlayback(last ? { plan, start, events, animated, record: last, backward: back } : null);
    setActivity(null);
    if (narrating) setCaption("");
    else if (back) setCaption(`Stepped back to step ${view.step}: the values saved in the recording are restored (nothing runs backwards). ${valueChanges(last!, "backward").slice(0, 2).join(" · ")}`);
    else if (!p || single) setCaption(last ? "" : "Initial state: no instruction has run yet.");
    else if (view.step < p.step) {
      setCaption(`State rebuilt at step ${view.step} from the recording (no instruction runs backwards).`);
    } else {
      const n = view.step - p.step;
      setCaption(`${n} instructions ran at once: the aggregated activity${n > MAX_AGGREGATE ? ` of the last ${MAX_AGGREGATE}` : ""} and the final state are shown.`);
      void controller.records(Math.max(p.step, view.step - MAX_AGGREGATE), view.step, MAX_AGGREGATE)?.then((recs) => {
        if (prev.current === view) setActivity(aggregate(recs.map((r) => datapathEvents(r)), mode));
      });
    }
    // Director mode: move only when the active area changes.
    if (useApp.getState().follow && memory) {
      const mem = events.find((e) => e.kind === "memRead" || e.kind === "memWrite");
      const tile = mem && (mem.kind === "memRead" || mem.kind === "memWrite") ? tileOf(memory, mem.addr) : null;
      const next = tile ? areaPreset(tile.area) : "cpu";
      if (next !== useApp.getState().camera) useApp.setState({ camera: next });
    }
  }, [view]); // only a new position starts a new playback

  // Narrated walk: the stage on screen changed (the student pressed an arrow): show it and lean the camera towards it.
  const walk = useApp((s) => s.walk);
  const narrate = useApp((s) => s.narrate);
  const focusUnit = useApp((s) => s.focusUnit);
  useEffect(() => {
    if (!walk || !view?.previous || walk.step !== view.step) return;
    const events = datapathEvents(view.previous);
    const plan = walkPlan(view.previous, events, mode, walk.index, STAGE_MS[speed] ?? 1100);
    setPlayback({ plan, start: performance.now(), events, animated: true, record: view.previous, backward: false });
    setCaption("");
    const ev = events[plan.at(-1)?.eventIndex ?? -1];
    const tile = memory && ev && (ev.kind === "memRead" || ev.kind === "memWrite") ? tileOf(memory, ev.addr) : null;
    const flow = plan.at(-1)?.flows[0];
    useApp.setState({ focusUnit: plan.at(-1)?.unit ?? null, focusFrom: flow?.from ?? null, focusTo: flow?.to ?? null, focusTile: tile ? { x: tile.pos.x, z: tile.pos.z } : null });
  }, [walk]);
  useEffect(() => { if (!narrate) useApp.setState({ walk: null, focusUnit: null, focusFrom: null, focusTo: null, focusTile: null, autoplay: false }); }, [narrate]);
  // The machine opens narrated and on automatic; leaving it pauses the automatic mode, and Auto starts it again.
  useEffect(() => { const s = useApp.getState(); if (!tourOnly && s.narrate && s.tour === null && s.parts === null) useApp.setState({ autoplay: true }); return () => useApp.setState({ autoplay: false, ...(tourOnly ? {} : { parts: null }) }); }, []);
  // The number of stages of an instruction depends on the level: a new level starts the instruction over.
  useEffect(() => { useApp.setState({ walk: null, focusUnit: null, focusFrom: null, focusTo: null, focusTile: null }); }, [mode]);
  useEffect(() => () => useApp.setState({ walk: null, focusUnit: null, focusFrom: null, focusTo: null, focusTile: null, hoverUnit: null }), []);
  // "Meet the parts": a camera tour of the CPU, one part at a time, with a card that says what it is in everyday words.
  const parts = useApp((s) => s.parts);
  const part = parts !== null ? PARTS[parts] ?? null : null;
  useEffect(() => {
    if (!part) return;
    const quiet = { autoplay: false, walk: null, focusFrom: null, focusTo: null, focusTile: null };
    if (part.unit) {
      // Next/Back always give the camera back to the tour, also after the student moved it by hand ("free").
      const cam = useApp.getState().camera;
      useApp.setState({ ...quiet, focusUnit: part.unit, ...(tourOnly ? { selection3d: { type: "unit" as const, unit: part.unit } } : {}), ...(cam !== "cpu" && cam !== "general" ? { camera: (tourOnly ? "general" : "cpu") as CameraPreset } : {}) });
    } else {
      // A memory part: the camera goes to that area of memory.
      useApp.setState({ ...quiet, focusUnit: null, ...(tourOnly ? { selection3d: null } : {}), camera: (part.area === "program" ? "ram" : part.area) as CameraPreset });
    }
  }, [part]);
  const endParts = (run: boolean) => { useApp.setState({ parts: null, focusUnit: null, ...(tourOnly ? { selection3d: null } : {}), camera: tourOnly ? "general" : "cpu", ...(!tourOnly && run && useApp.getState().narrate ? { autoplay: true } : {}) }); };
  const partPoint = part?.area ? { x: AREA_ORIGIN[part.area].x, y: 0.4, z: AREA_ORIGIN[part.area].z + 1.1 } : null;
  const cardRef = useRef<HTMLDivElement>(null);
  const stage = walk && view?.previous && walk.step === view.step && playback ? playback.plan[walk.index] ?? null : null;
  const stageCount = walk && view?.previous ? walkLength(datapathEvents(view.previous), mode) : 0;
  const walkEvents = useMemo(() => (walk && view?.previous ? datapathEvents(view.previous).filter((e) => isAnimated(e, mode)) : []), [walk?.step, view?.previous, mode]);
  const cLine = view?.previous && program?.lines ? program.lines.at(view.previous.pc) || 0 : 0;
  const sourceText = useApp((s) => s.builtSource ?? s.source);
  const cCode = cLine > 0 ? (sourceText.split("\n")[cLine - 1] ?? "").trim() : "";
  const hoverUnit = useApp((s) => s.hoverUnit);
  const tip = useRef<HTMLDivElement>(null), pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => { const t = tip.current; if (t) t.style.transform = `translate(${pointer.current.x + 16}px, ${pointer.current.y + 18}px)`; };
    const move = (e: PointerEvent) => { const r = el.getBoundingClientRect(); pointer.current = { x: Math.min(e.clientX - r.left, r.width - 280), y: e.clientY - r.top }; place(); };
    el.addEventListener("pointermove", move);
    place();
    return () => el.removeEventListener("pointermove", move);
  }, [hoverUnit]);

  // Keyboard: C toggles director (follow) and free camera, 1..6 choose a view (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (tourOnly) return;
      if (shortcutBlocked(e) || isEditing(e) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.key === "c" || e.key === "C") useApp.setState((s) => ({ follow: !s.follow }));
      const presets = Object.keys(PRESETS) as CameraPreset[];
      const n = Number(e.key);
      if (n >= 1 && n <= presets.length) useApp.setState({ camera: presets[n - 1]! });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tourOnly]);

  /** Selects the page holding an address (or the zone that nobody may access) and moves the camera there. */
  const goTo = (text: string) => {
    const a = parseAddress(text);
    if (a === null) { setGoNote("Type an address such as 0x10000, 10000h or a decimal number."); return; }
    if (!memory) return;
    const zone = forbiddenAt(memory, a);
    if (zone) { useApp.setState({ selection3d: { type: "forbidden", name: zone.name }, camera: "general" }); setGoNote(`${hex32(a)} is in a no-access zone: touching it stops the program.`); return; }
    const tile = tileOf(memory, a);
    if (!tile) { setGoNote(`${hex32(a)} has no page drawn right now (outside the mapped memory or the drawn pages). Open it in the 2D memory panel.`); return; }
    useApp.setState({ selection3d: { type: "page", page: tile.page }, memoryAddress: tile.page << 12, camera: areaPreset(tile.area) });
    setGoNote(`${hex32(a)} is in page ${hex32(tile.page << 12)} (${tile.region}).`);
  };
  const onLost = useCallback(() => setLost(true), []);
  const onProgress = (i: number) => {
    if (playback?.backward) return; // the caption keeps saying that the state is being restored
    const a = playback?.plan[i];
    if (a && !useApp.getState().walk) setCaption(`Step ${a.step} · ${a.label}`);
  };

  if (!webgl) {
    return (
      <section className="panel world" aria-label="3D world">
        <div className="world-fallback" role="alert">
          <p>This browser cannot show 3D graphics (WebGL 2 is not available).</p>
          <p>All the information is in the 2D view, which works without 3D.</p>
          <button type="button" onClick={() => useApp.setState({ workspace: "debugger" })}>Go to the 2D view</button>
        </div>
      </section>
    );
  }

  return (
    <section className="panel world" aria-label="3D world" ref={box} data-testid="world" data-animations={playback?.plan.length ?? 0} data-camera={camera} data-ready={ready && !lost}>
      <div className="world-stage">
        {!tourOnly && <div className="world-toolbar" role="toolbar" aria-label="Camera">
          <div className="cam-group" role="group" aria-label="Views">
            {(Object.keys(PRESETS) as (keyof typeof PRESETS)[]).map((k, i) => (
              <button key={k} type="button" className={camera === k ? "on" : ""} aria-pressed={camera === k} onClick={() => useApp.setState({ camera: k })} title={`${PRESETS[k].label} view (${i + 1})`}>{PRESETS[k].label}</button>
            ))}
          </div>
          <details className="menu" data-testid="world-menu">
            <summary title="Camera follow, go to an address and graphics quality"><Icon name="more" /><span className="sr-only">More</span></summary>
            <div className="menu-pop">
              <label className="check" title="The camera moves to the area of the active instruction when it changes (key C)">
                <input type="checkbox" checked={follow} onChange={(e) => useApp.setState({ follow: e.target.checked })} /> Follow the instruction with the camera
              </label>
              <form className="goto" onSubmit={(e) => { e.preventDefault(); goTo(goText); }}>
                <label className="sr-only" htmlFor="goto-addr">Go to an address</label>
                <input id="goto-addr" className="mono" value={goText} onChange={(e) => setGoText(e.target.value)} placeholder="go to 0x…" size={11} />
                <button type="submit" className="btn">Go</button>
              </form>
              <label title="Graphics quality">Quality
                <select value={quality} onChange={(e) => useApp.setState({ quality: e.target.value as "high" | "low" })}>
                  <option value="high">High</option><option value="low">Low</option>
                </select>
              </label>
              <button type="button" className="btn" onClick={() => useApp.setState({ camera: "general" })}>Reset the camera</button>
            </div>
          </details>
          <button type="button" className={`btn${narrate ? " on" : ""}`} data-testid="narrate-toggle" aria-label="Narrate" aria-pressed={narrate} title="Walk through each instruction stage by stage, with a card explaining what the machine is doing"
            onClick={() => { useApp.setState({ narrate: !narrate }); writePrefs({ narrate: !narrate }); }}><Icon name="route" size={15} /><span className="tb-label">Narrate</span></button>
          <button type="button" className={`btn${about ? " on" : ""}`} data-testid="about-toggle" aria-label="About" aria-pressed={about} title="Which CPU is this, what is real and what is simplified"
            onClick={() => setAbout(!about)}><Icon name="cpu" size={15} /><span className="tb-label">About</span></button>
          <button type="button" className={`btn${detailOpen ? " on" : ""}`} data-testid="detail-toggle" aria-label="Detail" aria-pressed={detailOpen} title="Detail of what just happened and of the chosen element"
            onClick={() => useApp.setState({ detailOpen: !detailOpen })}><Icon name="info" size={15} /><span className="tb-label">Detail</span></button>
        </div>}
        {goNote && <p className="world-toast" role="status" data-testid="goto-note">{goNote}</p>}
        {!tourOnly && <p className="world-note" title="The layout and the connections are conceptual (one possible RISC-V implementation, not a real chip); the values and addresses are those of the real execution. Drag to orbit, scroll to zoom, right-drag to pan.">
          Teaching model · real values</p>}
      {view && memory && !lost ? (
        <Canvas key={canvasId} className="world-canvas" frameloop={quality === "high" && !reducedMotion && !tourOnly && (playback !== null || activity !== null) ? "always" : "demand"} shadows={quality === "high" ? { type: THREE.PCFShadowMap } : false}
          dpr={quality === "high" ? [1, 2] : 1} gl={{ antialias: false, powerPreference: "high-performance" }}
          camera={{ fov: 45, near: 0.1, far: 200, position: [0, 24, 16] }}
          onCreated={({ gl }) => gl.domElement.setAttribute("aria-hidden", "true")}
          onPointerMissed={() => useApp.setState({ selection3d: null })}>
          <ContextLossWatcher onLost={onLost} onReady={setReady} />
          <CameraRig reducedMotion={reducedMotion} />
          <CalloutProbe card={cardRef} unit={part ? part.unit ?? null : stage ? focusUnit : null} point={partPoint} />
          {import.meta.env.MODE === "test" && <><FpsProbe target={box} high={quality === "high"} /><ProjectionProbe target={box} /></>}
          <Scene idle={tourOnly} view={view} memory={memory} playback={playback} activity={activity} onProgress={onProgress} reducedMotion={reducedMotion} quality={quality} changed={changed} />
        </Canvas>
      ) : lost ? (
        <div className="world-fallback" role="alert">
          <p>The graphics context was lost (the GPU restarted or too many tabs use 3D). The execution was not affected.</p>
          <button type="button" onClick={() => { setLost(false); setCanvasKey((k) => k + 1); }}>Retry</button>
          <button type="button" onClick={() => useApp.setState({ workspace: "debugger" })}>Go to the 2D view</button>
        </div>
      ) : (
        <div className="world-fallback"><p>Compile a program to step into the machine.</p></div>
      )}
      {/* The cards and the stage controls. They float over the machine; on a phone held upright they sit under it. */}
      <div className="world-dock">
      {part && parts !== null && (
        <div className="narrator parts-card" ref={cardRef} data-testid="parts-card" key={`part-${parts}`} aria-live="polite">
          <div className="narrator-in sem-current">
            <div className="nar-head">
              <span className="nar-stage">Meet the parts · {parts + 1} of {PARTS.length}</span>
              <span className="nar-dots">{PARTS.map((_, i) => <i key={i} className={i < parts ? "done" : i === parts ? "on" : ""} />)}</span>
            </div>
            <p className="part-title">{part.title}</p>
            <p className="nar-text"><Terms text={part.text} /></p>
            <div className="part-actions">
              <button type="button" className="nar-next" onClick={() => (parts + 1 >= PARTS.length ? endParts(true) : useApp.setState({ parts: parts + 1 }))}>
                {parts + 1 >= PARTS.length ? (tourOnly ? "Finish the tour" : "Run the first instruction") : "Next part"} <span aria-hidden="true">→</span>
              </button>
              <button type="button" className="nar-skip" onClick={() => endParts(false)}>Skip</button>
            </div>
          </div>
        </div>
      )}
      {stage && walk && (
        <div className="narrator" ref={cardRef} data-testid="narrator" aria-live="polite" key={`${walk.step}-${walk.index}`}>
          <div className={`narrator-in sem-${stage.semantic}`}>
            <div className="nar-head">
              <span className="nar-stage">{STAGE_LABEL[playback!.events[stage.eventIndex]!.stage]}</span>
              <span className="nar-dots" aria-label={`Stage ${walk.index + 1} of ${stageCount}`}>
                {Array.from({ length: stageCount }, (_, i) => <i key={i} className={i < walk.index ? "done" : i === walk.index ? "on" : ""} />)}
              </span>
            </div>
            {cLine > 0 && walk.index === 0 && <p className="nar-line"><span>C line {cLine}</span><code>{cCode.slice(0, 44)}</code></p>}
            <p className="nar-text"><Terms text={stage.label} /></p>
            <button type="button" className="nar-next" onClick={() => void controller.forwardStep()}>
              {walk.index >= stageCount - 1 ? "Next instruction" : "Next stage"} <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      )}
      {!tourOnly && narrate && view && program && !lost && <StagesPanel controller={controller} walkEvents={walkEvents} />}
      </div>
      {hoverUnit && !stage && <div className="unit-tip" ref={tip}><b>{UNIT_NAME[hoverUnit as keyof typeof UNIT_NAME]}</b><span>{UNIT_ROLE[hoverUnit as keyof typeof UNIT_ROLE]}</span></div>}
      {!tourOnly && about && (
        <div className="detail-float about-float" role="dialog" aria-label="About this CPU">
          <button type="button" className="btn icon-btn about-close" onClick={() => setAbout(false)} aria-label="Close"><Icon name="x" size={15} /></button>
          <CpuDatasheet compact />
        </div>
      )}
      {!tourOnly && detailOpen && view && <div className="detail-float"><Inspector onClose={() => useApp.setState({ detailOpen: false })} /></div>}
      {!tourOnly && view && !lost && (
        <div className="world-overlay">
          <p className="world-caption" aria-live="polite" data-testid="world-caption">{caption}</p>
        </div>
      )}
      </div>
    </section>
  );
}
