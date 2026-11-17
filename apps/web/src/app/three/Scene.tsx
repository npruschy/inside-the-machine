// The 3D world. Everything drawn comes from the emulator's real state (the current View) and from the datapath
// model's events for the instruction that just executed; the layout itself is didactic (packages/viz/scene).
import { ALU_SYMBOL, num, type DatapathEvent, type Unit } from "@itm/datapath-model";
import type { StepRecord } from "@itm/trace";
import { SEMANTIC, SURFACE, TEXT } from "@itm/ui-kit";
import {
  ABI_NAMES, AREA_NAME, AREA_ORIGIN, FRAME, UNIT_POS, framePosition, hex32, pointAt, tileOf, wireRoute,
  blockContaining, valueChanges, type Activity, type Animation, type MemoryScene, type Semantic, type Vec3,
} from "@itm/viz";
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import type React from "react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { View } from "../../emulation-service";
import { pointerValue } from "../panels/address";
import { useApp, type Selection3D } from "../store";
import { ActiveWires, BoardBase, Chip, Pins, RegisterFile, Wires, glow as glowColor } from "./Board";
import { Backdrop, Bloom, Dust, Environment, Lights } from "./Effects";
import { hatchTexture } from "./procedural";
import { roundedBox } from "./shapes";
import { packetFollow } from "./follow";
import { UNIT_ANALOGY } from "./unit-info";
import { ConstSize, FlatLabel, Label } from "./Label";

const color = (s: Semantic) => SEMANTIC[s].color;
const REGION_COLOR: Record<string, string> = {
  text: "#3f7fc0", rodata: "#b08d3a", data: "#3f9a6a", bss: "#58ab82", heap: "#3a9aa6", stack: "#7a68c4",
};
const AREA_COLOR = { program: SEMANTIC.read.color, heap: SEMANTIC.ok.color, stack: SEMANTIC.stack.color } as const;
const box = new THREE.BoxGeometry(1, 1, 1);
const tileGeo = roundedBox(0.62, 0.1, 0.62, 0.09, 3);
const sphere = new THREE.SphereGeometry(0.13, 16, 12);

const above = (p: Vec3, dy = 0.45): THREE.Vector3 => new THREE.Vector3(p.x, p.y + dy, p.z);
const select = (s: Selection3D) => (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); useApp.setState({ selection3d: s }); };
const hover = (on: boolean) => () => { document.body.style.cursor = on ? "pointer" : ""; };

export interface Playback {
  plan: Animation[];
  /** performance.now() when the plan started. */
  start: number;
  /** Played over time (one instruction forward or back); false for the static end state shown after a jump. */
  animated: boolean;
  /** The instruction shown (the one just executed, or the one being undone) and the direction of the playback. */
  record: StepRecord;
  backward: boolean;
  events: DatapathEvent[];
}

/** What a unit is doing in the played instruction, as a short line printed under its name (real values). */
function unitDetail(unit: Unit, events: DatapathEvent[], nextText: string | null, pc: number): string | null {
  for (const e of events) {
    if (e.unit !== unit && !(unit === "wbMux" && e.kind === "writeback")) continue;
    switch (e.kind) {
      case "alu": return `${num(e.a)} ${ALU_SYMBOL[e.op]} ${num(e.b)} = ${num(e.result)}`;
      case "immGen": return `imm ${num(e.imm)}`;
      case "memRead": case "memWrite": return hex32(e.addr);
      case "branchDecision": return e.taken ? "taken" : "not taken";
      case "branchTarget": return `→ ${hex32(e.target)}`;
      case "pcUpdate": return e.source === "pc+4" ? `→ ${hex32(e.to)}` : `jumps to ${hex32(e.to)}`;
      case "pcIncrement": return hex32(e.pcPlus4);
      case "decode": return e.mnemonic;
      case "writeback": return e.source === "system" ? null : `${ABI_NAMES[e.reg]} = ${num(e.value)}`;
      case "system": return `ecall ${e.number}`;
      default: break;
    }
  }
  if (unit === "pc") return hex32(pc);
  if (unit === "imem") return nextText;
  return null;
}

/** The page holding a selected variable, and its bytes. */
function VariableMarker({ scene, sel }: { scene: MemoryScene; sel: Extract<Selection3D, { type: "variable" }> }) {
  const tile = tileOf(scene, sel.address);
  if (!tile) return null;
  return (
    <group position={[tile.pos.x, 0.3, tile.pos.z]}>
      <mesh geometry={box} position={[0, 0.5, 0]} scale={[0.07, 1, 0.07]}><meshBasicMaterial color={SEMANTIC.current.color} toneMapped={false} /></mesh>
      <mesh geometry={sphere} position={[0, 1.05, 0]}><meshBasicMaterial color={SEMANTIC.current.color} toneMapped={false} /></mesh>
      <Label text={`▶ ${sel.name} @ ${hex32(sel.address)} (${sel.size} B)`} position={[0, 1.5, 0]} height={0.22} color={SEMANTIC.current.color} background mono />
    </group>
  );
}

/** The conceptual links between pointer variables of the selected frame and the heap blocks they point into (derived). */
function PointerLinks({ scene, view, frame }: { scene: MemoryScene; view: View; frame: number }) {
  const entry = view.stack[frame];
  if (!entry?.view) return null;
  const visible = view.stack.filter((e, i) => i <= frame).length - 1;
  const from = framePosition(Math.max(0, visible));
  const items: React.ReactElement[] = [];
  for (const v of entry.view.variables) {
    const addr = pointerValue(v.typeName, v.value);
    if (addr === null) continue;
    const ref = blockContaining(view.heap.live, addr);
    const tile = ref && tileOf(scene, ref.block.address);
    if (!ref || !tile) continue;
    items.push(
      <MemoryLink key={v.name} from={new THREE.Vector3(from.x, from.y + 0.3, from.z)} to={new THREE.Vector3(tile.pos.x, 0.5, tile.pos.z)} semantic="stack" dashed
        label={`${v.name} → bloque de ${ref.block.size} B${ref.offset ? ` (+${ref.offset})` : ""} · derivado`} />,
    );
  }
  return <>{items}</>;
}

/** Zones that no access may touch: the instruction that tries traps. Drawn with a dashed red outline and a label. */
function ForbiddenZones({ scene, selected }: { scene: MemoryScene; selected: string | null }) {
  const hatch = useMemo(() => { const t = hatchTexture().clone(); t.needsUpdate = true; t.repeat.set(5, 1.4); return t; }, []);
  useEffect(() => () => hatch.dispose(), [hatch]);
  return (
    <>
      {scene.forbidden.map((z) => (
        <group key={z.name} position={[z.pos.x, 0, z.pos.z]}>
          <mesh geometry={roundedBox(4.0, 0.08, 1.15, 0.14, 3)} position={[0, 0.02, 0]} onClick={select({ type: "forbidden", name: z.name })} onPointerOver={hover(true)} onPointerOut={hover(false)}>
            <meshStandardMaterial map={hatch} roughness={0.8} />
          </mesh>
          {selected === z.name && <mesh geometry={roundedBox(4.2, 0.14, 1.35, 0.18, 3)} position={[0, 0.0, 0]} raycast={() => null}><meshBasicMaterial color={glowColor(SEMANTIC.current.color, 1.6)} side={THREE.BackSide} toneMapped={false} /></mesh>}
          <mesh position={[0, 0.07, 0]} raycast={() => null}><planeGeometry args={[3.5, 0.78]} /><meshBasicMaterial color="#1b0d11" transparent opacity={0.82} depthWrite={false} /></mesh>
          <FlatLabel text={`⚠ no access: ${z.name === "null-page" ? "null page" : "guard zone"}`} position={[0, 0.09, -0.14]} height={0.34} maxWidth={3.3} color="#ff9b9b" />
          <FlatLabel text={`${hex32(z.start)}–${hex32(z.end - 1)}`} position={[0, 0.09, 0.22]} height={0.26} maxWidth={3.3} color="#ff9b9b" mono />
        </group>
      ))}
    </>
  );
}

function Memory({ scene, view, selectedPage, selectedHeap, changed, labels }: { scene: MemoryScene; view: View; selectedPage: number | null; selectedHeap: number | null; changed: ReadonlySet<number>; labels: boolean }) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = ref.current;
    if (!m) return;
    const mat = new THREE.Matrix4(), c = new THREE.Color();
    scene.tiles.forEach((t, i) => {
      mat.makeTranslation(t.pos.x, t.pos.y + 0.12, t.pos.z);
      m.setMatrixAt(i, mat);
      m.setColorAt(i, c.set(t.page === selectedPage ? SEMANTIC.current.color : changed.has(t.page) ? SEMANTIC.write.color : REGION_COLOR[t.region] ?? SURFACE.graphite));
    });
    m.count = scene.tiles.length;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }, [scene, selectedPage, changed]);
  return (
    <group>
      {(["program", "heap", "stack"] as const).map((a) => {
        const o = AREA_ORIGIN[a];
        const hidden = scene.hidden[a];
        return (
          <group key={a}>
            <mesh geometry={roundedBox(4.9, 0.2, 4.1, 0.24, 4)} position={[o.x, o.y - 0.02, o.z + 1.1]} castShadow receiveShadow>
              <meshPhysicalMaterial color="#22385f" metalness={0.4} roughness={0.45} clearcoat={0.5} clearcoatRoughness={0.35} />
            </mesh>
            <mesh geometry={roundedBox(4.5, 0.05, 0.1, 0.04, 2)} position={[o.x, o.y + 0.1, o.z - 0.78]}>
              <meshBasicMaterial color={glowColor(AREA_COLOR[a], 1.5)} toneMapped={false} />
            </mesh>
            <FlatLabel text={AREA_NAME[a] + (hidden ? `  (+${hidden} pages not drawn)` : "")} position={[o.x, 0.1, o.z + 3.2]} height={0.5} maxWidth={4.3} color={a === "stack" ? "#c4b5fd" : a === "heap" ? "#86efac" : "#bae6fd"} />
          </group>
        );
      })}
      {labels && scene.tiles.map((t) => (
        <FlatLabel key={t.page} text={`${(t.page << 12).toString(16)}\n${t.region}`} position={[t.pos.x, 0.2, t.pos.z]} height={0.4} maxWidth={0.58}
          color={t.page === selectedPage ? "#0b0f14" : TEXT.fg} mono />
      ))}
      <instancedMesh ref={ref} args={[tileGeo, undefined, Math.max(1, scene.tiles.length)]} castShadow
        onClick={(e) => { e.stopPropagation(); const t = e.instanceId !== undefined ? scene.tiles[e.instanceId] : undefined; if (t) useApp.setState({ selection3d: { type: "page", page: t.page }, memoryAddress: t.page << 12 }); }}
        onPointerOver={hover(true)} onPointerOut={hover(false)}>
        <meshPhysicalMaterial roughness={0.4} metalness={0.2} clearcoat={0.5} clearcoatRoughness={0.3} />
      </instancedMesh>
      <HeapBlocks scene={scene} view={view} selected={selectedHeap} />
    </group>
  );
}

function HeapBlocks({ scene, view, selected }: { scene: MemoryScene; view: View; selected: number | null }) {
  const blocks = [...view.heap.live.map((b) => ({ b, live: true })), ...view.heap.freed.map((b) => ({ b, live: false }))].slice(0, 60);
  const perTile = new Map<number, number>();
  return (
    <>
      {blocks.map(({ b, live }) => {
        const t = tileOf(scene, b.address);
        if (!t) return null;
        const k = perTile.get(t.page) ?? 0;
        perTile.set(t.page, k + 1);
        const h = 0.12 + Math.log2(Math.max(2, b.size)) * 0.04;
        return (
          <group key={`${b.id}-${live}`}>
            <mesh geometry={roundedBox(0.46, h, 0.46, 0.08, 3)} position={[t.pos.x, 0.25 + k * 0.32 + h / 2, t.pos.z]}
              onClick={select({ type: "heap", id: b.id })} onPointerOver={hover(true)} onPointerOut={hover(false)}>
              <meshPhysicalMaterial color={live ? "#3fcf7a" : "#8896ab"} transparent={!live} opacity={live ? 1 : 0.35} roughness={0.35} clearcoat={0.6}
                emissive={b.id === selected ? SEMANTIC.current.color : live ? "#0f5a30" : "#000000"} emissiveIntensity={b.id === selected ? 0.9 : live ? 0.5 : 0} />
            </mesh>
            {blocks.length <= 12 && (
              <Label text={`${live ? "" : "freed · "}${b.size} B @ ${hex32(b.address)}`} position={[t.pos.x, 0.55 + k * 0.32 + h, t.pos.z]} height={0.16}
                color={live ? SEMANTIC.ok.color : TEXT.muted} background mono />
            )}
          </group>
        );
      })}
    </>
  );
}

/** A runaway recursion has tens of thousands of frames: only the innermost are drawn. */
const MAX_DRAWN_FRAMES = 24;

function StackFrames({ view, selected, beginner }: { view: View; selected: number | null; beginner: boolean }) {
  const frames = view.stack.map((e, index) => ({ e, index })).filter(({ e }) => !beginner || e.view !== null).slice(-MAX_DRAWN_FRAMES); // the innermost ones
  return (
    <>
      {frames.map(({ e, index }, i) => {
        const p = framePosition(i);
        const innermost = i === frames.length - 1;
        return (
          <group key={`${e.frame.callStep}-${index}`} position={[p.x, p.y, p.z]}>
            <mesh geometry={roundedBox(FRAME.width, FRAME.height, FRAME.depth, 0.14, 4)} castShadow onClick={select({ type: "frame", index })} onPointerOver={hover(true)} onPointerOut={hover(false)}>
              <meshPhysicalMaterial color={innermost ? "#8b6fe6" : "#5b4f9a"} metalness={0.25} roughness={0.38} clearcoat={0.6} clearcoatRoughness={0.3}
                emissive={index === selected ? SEMANTIC.current.color : innermost ? "#3a2a7a" : "#000000"} emissiveIntensity={index === selected ? 0.7 : innermost ? 0.35 : 0} />
            </mesh>
            <Label text={`${SEMANTIC.stack.symbol} ${e.frame.function}${e.view?.line ? ` · line ${e.view.line}` : ""}`} position={[0, 0.02, FRAME.depth / 2 + 0.25]} height={0.24} color={TEXT.fg} background />
          </group>
        );
      })}
    </>
  );
}

/** A value travelling along its wire, visible only during its time window (updated per frame). */
function Packet({ from, to, label, semantic, startAt, durationMs }: {
  from: Unit; to: Unit; label: string; semantic: Semantic; startAt: number; durationMs: number;
}) {
  const group = useRef<THREE.Group>(null), ball = useRef<THREE.Mesh>(null), tag = useRef<THREE.Group>(null);
  const trail = useRef<(THREE.Mesh | null)[]>([]);
  const route = useMemo(() => wireRoute(from, to), [from, to]);
  useFrame(() => {
    const raw = (performance.now() - startAt) / durationMs;
    const visible = raw >= 0 && raw < 1;
    group.current!.visible = visible;
    if (!visible) return;
    // Ease in and out: the data leaves the unit gently and arrives softly.
    const t = raw * raw * (3 - 2 * raw);
    const p = pointAt(route, t);
    packetFollow.x = p.x; packetFollow.z = p.z; packetFollow.at = performance.now();
    ball.current!.position.set(p.x, p.y + 0.22, p.z);
    // A short comet behind the value, so the direction of travel reads at a glance.
    trail.current.forEach((m, i) => { if (m) { const q = pointAt(route, Math.max(0, t - 0.035 * (i + 1))); m.position.set(q.x, q.y + 0.2, q.z); } });
    tag.current!.position.set(p.x, p.y + 0.8, p.z);
  });
  return (
    <group ref={group} visible={false}>
      <mesh ref={ball} geometry={sphere} scale={1.6}><meshBasicMaterial color={glowColor(color(semantic), 2.2)} toneMapped={false} /></mesh>
      {[0, 1, 2].map((i) => (
        <mesh key={i} ref={(m) => { trail.current[i] = m; }} geometry={sphere} scale={1.3 - i * 0.28}>
          <meshBasicMaterial color={glowColor(color(semantic), 1.6)} transparent opacity={0.6 - i * 0.17} toneMapped={false} />
        </mesh>
      ))}
      <group ref={tag}><ConstSize><Label text={label} position={[0, 0, 0]} height={0.3} color={color(semantic)} background mono /></ConstSize></group>
    </group>
  );
}

/** A memory access of the instruction: a conceptual link from the data-memory unit to the page, kept visible. */
function MemoryLink({ from, to, label, semantic, dashed = false }: { from: THREE.Vector3; to: THREE.Vector3; label: string; semantic: Semantic; dashed?: boolean }) {
  const curve = useMemo(() => {
    const mid = from.clone().add(to).multiplyScalar(0.5);
    mid.y += 2;
    return new THREE.QuadraticBezierCurve3(from, mid, to);
  }, [from, to]);
  const tube = useMemo(() => new THREE.TubeGeometry(curve, 40, 0.03, 6, false), [curve]);
  useEffect(() => () => tube.dispose(), [tube]);
  return (
    <group>
      <mesh geometry={tube}><meshBasicMaterial color={color(semantic)} transparent opacity={dashed ? 0.35 : 0.6} wireframe={dashed} /></mesh>
      <mesh geometry={tileGeo} position={[to.x, 0.24, to.z]} scale={[1.15, 1.6, 1.15]}><meshBasicMaterial color={color(semantic)} wireframe /></mesh>
      <group position={[to.x, 0.95, to.z]}><ConstSize><Label text={label} position={[0, 0, 0]} height={0.24} color={color(semantic)} background mono /></ConstSize></group>
    </group>
  );
}


/** Plays the plan of the last instruction; when it ends, the final state (glows, memory links) stays visible. */
function PlaybackLayer({ playback, scene, onProgress, reducedMotion }: { playback: Playback | null; scene: MemoryScene; onProgress: (i: number) => void; reducedMotion: boolean }) {
  const { invalidate } = useThree();
  const variable = useApp((s) => (s.selection3d?.type === "variable" ? s.selection3d : null));
  const lastIndex = useRef(-2);
  useEffect(() => { lastIndex.current = -2; invalidate(); }, [playback, invalidate]);
  useFrame(() => {
    if (!playback) return;
    const t = performance.now() - playback.start;
    const end = playback.plan.reduce((m, a) => Math.max(m, a.startMs + a.durationMs), 0);
    const i = playback.plan.findIndex((a) => t >= a.startMs && t < a.startMs + a.durationMs);
    const idx = i >= 0 ? i : t >= end ? playback.plan.length - 1 : -1;
    if (idx !== lastIndex.current) { lastIndex.current = idx; if (playback.animated) onProgress(idx); }
    if (t < end) invalidate();
  });
  if (!playback) return null;
  const items: React.ReactElement[] = [];
  const changes = valueChanges(playback.record, playback.backward ? "backward" : "forward").filter((l) => !l.startsWith("◂ pc"));
  // During a narrated walk only the stages reached so far are shown: reads with the register reads, writes with the write-back.
  const kinds = new Set(playback.plan.map((a) => a.kind)), shownEvents = new Set(playback.plan.map((a) => a.eventIndex));
  const reads = playback.backward || !kinds.has("regRead") ? [] : playback.record.regReads.filter((r) => r.reg !== 0).map((r) => `◂ ${ABI_NAMES[r.reg]} = ${num(r.value)}`);
  const lines = [...reads, ...(kinds.has("writeback") ? changes : []).filter((l) => l.startsWith("✎ ") && /^✎ [a-z]/.test(l) || l.startsWith("◂ ") && playback.backward)].slice(0, 5);
  items.push(<ActiveWires key="wires" plan={playback.plan} />);
  if (lines.length > 0) {
    items.push(
      <group key="changes" position={[UNIT_POS.regfile.x, 1.2, UNIT_POS.regfile.z + 2.5]}>
        <ConstSize><Label text={lines.join("\n")} position={[0, 0, 0]} height={0.4} color={playback.backward ? SEMANTIC.read.color : SEMANTIC.write.color} background mono /></ConstSize>
      </group>,
    );
  }
  if (!reducedMotion) {
    playback.plan.forEach((a, k) => a.flows.forEach((f, j) => items.push(
      <Packet key={`${k}-${j}`} from={f.from} to={f.to} label={`${f.label}: ${num(f.value)}`} semantic={a.semantic}
        startAt={playback.start + a.startMs} durationMs={Math.max(1, a.durationMs)} />,
    )));
  }
  playback.events.forEach((e, k) => {
    if (e.kind !== "memRead" && e.kind !== "memWrite") return;
    if (!shownEvents.has(k)) return;
    const tile = tileOf(scene, e.addr);
    if (!tile) return;
    const sem: Semantic = e.kind === "memRead" ? "read" : "write";
    const ofVariable = variable !== null && e.addr < variable.address + variable.size && variable.address < e.addr + e.size;
    items.push(<MemoryLink key={`mem-${k}`} from={above(UNIT_POS.dmem, 0.3)} to={new THREE.Vector3(tile.pos.x, 0.3, tile.pos.z)} semantic={sem}
      label={(ofVariable ? `${variable!.name}: ` : "") + (playback.backward ? `◂ restores ${e.size} B at ${hex32(e.addr)}` : `${e.kind === "memRead" ? "◂ reads" : "✎ writes"} ${e.size} B at ${hex32(e.addr)} = ${num(e.value)}`)} />);
  });
  return <>{items}</>;
}

export function Scene({ view: realView, memory, playback, activity, onProgress, reducedMotion, quality, changed, idle = false }: {
  idle?: boolean;
  view: View; memory: MemoryScene; playback: Playback | null; activity: Activity | null; changed: ReadonlySet<number>;
  onProgress: (i: number) => void; reducedMotion: boolean; quality: "high" | "low";
}) {
  // In the components tour nothing is happening: no instruction, no values, no frames or heap blocks, nothing lit.
  const view = useMemo(() => (idle ? { ...realView, previous: null, stack: [], heap: { ...realView.heap, live: [], freed: [] } } : realView), [idle, realView]);
  const ambient = quality === "high" && !reducedMotion;
  const selection = useApp((s) => s.selection3d);
  const camera = useApp((s) => s.camera);
  const mode = useApp((s) => s.mode);
  const nextText = useApp((s) => (s.program && view.next ? s.program.disassembly[s.program.byAddress.get(view.next.pc) ?? -1]?.text ?? view.next.instr.mnemonic : null));

  // Units lit by the last instruction (its semantic), or by aggregated activity after a jump.
  const glow = new Map<Unit, Semantic>();
  for (const a of playback?.plan ?? []) glow.set(a.unit, a.semantic);
  const maxAct = activity ? Math.max(1, ...activity.perUnit.values()) : 1;
  return (
    <>
      <Backdrop />
      <Environment />
      <Lights shadows={quality === "high"} />
      {quality === "high" && <Bloom />}
      {ambient && <Dust />}

      <BoardBase />
      <Wires ambient={ambient} />
      <Pins />
      {(Object.keys(UNIT_POS) as Unit[]).filter((u) => u !== "regfile").map((u) => {
        const act = activity?.perUnit.get(u) ?? 0;
        const g = glow.get(u) ?? (act > 0 ? "current" : null);
        return <Chip key={u} unit={u} lit={g} level={glow.has(u) ? 1 : act / maxAct} selected={selection?.type === "unit" && selection.unit === u}
          detail={idle ? null : unitDetail(u, playback?.events ?? [], nextText, view.state.pc)} analogy={mode === "beginner" ? UNIT_ANALOGY[u] : null} />;
      })}
      <RegisterFile idle={idle} view={view} record={playback?.record ?? view.previous} selected={selection?.type === "register" ? selection.reg : null}
        lit={glow.get("regfile") ?? (activity?.perUnit.get("regfile") ? "current" : null)} />
      <Memory scene={memory} view={view} selectedPage={selection?.type === "page" ? selection.page : null} selectedHeap={selection?.type === "heap" ? selection.id : null} changed={changed} labels={camera === "ram" || camera === "heap" || camera === "stack"} />
      <ForbiddenZones scene={memory} selected={selection?.type === "forbidden" ? selection.name : null} />
      <StackFrames view={view} selected={selection?.type === "frame" ? selection.index : selection?.type === "variable" ? selection.frame : null} beginner={mode === "beginner"} />
      {selection?.type === "variable" && <VariableMarker scene={memory} sel={selection} />}
      {(selection?.type === "frame" || selection?.type === "variable") && selection.type !== undefined && (selection.type === "frame" ? selection.index : selection.frame) >= 0 && (
        <PointerLinks scene={memory} view={view} frame={selection.type === "frame" ? selection.index : selection.frame} />
      )}
      <PlaybackLayer playback={playback} scene={memory} onProgress={onProgress} reducedMotion={reducedMotion} />
    </>
  );
}
