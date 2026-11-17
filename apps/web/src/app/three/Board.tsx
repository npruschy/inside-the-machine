// The CPU as an object: a printed circuit board with the datapath units mounted on it as chips, and the wires of
// the datapath running between them. Everything here is presentation of the layout in @itm/viz; which chip is lit and
// what is printed on it comes from the played instruction.
import { FONT, SEMANTIC } from "@itm/ui-kit";
import {
  ABI_NAMES, CELL, COL_X, CPU, ROW_Z, UNIT_GROUP, UNIT_POS, UNIT_SHORT, UNIT_SIZE, WIRE_EDGES, registerCell, sizeOf, wireRoute,
  type Animation, type Semantic, type UnitGroup,
} from "@itm/viz";
import type { Unit } from "@itm/datapath-model";
import { useFrame } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { StepRecord } from "@itm/trace";
import type { View } from "../../emulation-service";
import { useApp } from "../store";
import { FlatLabel } from "./Label";
import { flowTexture } from "./procedural";
import { boardTexture } from "./procedural";
import { chipGeometry, roundedBox, tubeFor, type ChipKind } from "./shapes";

export const glow = (hex: string, k = 2.4): THREE.Color => new THREE.Color(hex).multiplyScalar(k);
const GROUP_COLOR: Record<UnitGroup, string> = { fetch: "#25528f", decode: "#4b3b8a", regs: "#136a73", exec: "#8f5d17", mem: "#20704a", system: "#6e3b49" };
const color = (s: Semantic) => SEMANTIC[s].color;
const TOP = CPU.size.y / 2;
const KIND: Partial<Record<Unit, ChipKind>> = { alu: "alu", pcMux: "mux", wbMux: "mux", pcAdder: "adder", branchAdder: "adder" };

const select = (u: Unit) => (e: { stopPropagation: () => void }) => { e.stopPropagation(); useApp.setState({ selection3d: { type: "unit", unit: u } }); };
const hover = (on: boolean) => () => { document.body.style.cursor = on ? "pointer" : ""; };
const hoverUnit = (u: Unit | null) => () => { document.body.style.cursor = u ? "pointer" : ""; useApp.setState({ hoverUnit: u }); };

/** The slab, its bevelled frame and the printed surface. */
export function BoardBase() {
  const tex = useMemo(() => boardTexture(CPU.size.x, CPU.size.z), []);
  const rim = 0.45;
  return (
    <group position={[CPU.center.x, CPU.center.y, CPU.center.z]}>
      <mesh geometry={roundedBox(CPU.size.x + rim * 2, CPU.size.y + 0.1, CPU.size.z + rim * 2, 0.3, 5)} position={[0, -0.05, 0]} castShadow receiveShadow>
        <meshPhysicalMaterial color="#17243a" metalness={0.55} roughness={0.38} clearcoat={0.6} clearcoatRoughness={0.3} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, TOP + 0.002, 0]} receiveShadow>
        <planeGeometry args={[CPU.size.x, CPU.size.z]} />
        <meshStandardMaterial map={tex} roughness={0.7} metalness={0.1} />
      </mesh>
      {/* The free corner of the grid carries the name of the machine. */}
      <FlatLabel text="CPU" position={[COL_X[0] - CPU.center.x, TOP + 0.02, ROW_Z[0] - CPU.center.z - 0.35]} height={0.9} maxWidth={2.5} color="#dbe8fb" />
      <FlatLabel text="RV32IM" position={[COL_X[0] - CPU.center.x, TOP + 0.02, ROW_Z[0] - CPU.center.z + 0.45]} height={0.5} maxWidth={2.5} color="#7fb6e8" mono />
      <FlatLabel text={"Teaching model: one possible\nRISC-V implementation, not a real chip"} position={[7.2 - CPU.center.x, TOP + 0.02, ROW_Z[2] - CPU.center.z]} height={0.5} maxWidth={5.4} color="#7f90a8" />
    </group>
  );
}

/** The metal legs of every chip, as one instanced mesh. */
export function Pins() {
  const ref = useRef<THREE.InstancedMesh>(null);
  const items = useMemo(() => {
    const out: THREE.Matrix4[] = [];
    for (const u of Object.keys(UNIT_POS) as Unit[]) {
      const p = UNIT_POS[u], { x: w, z: d } = sizeOf(u);
      const n = Math.max(3, Math.floor((w - 0.5) / 0.36));
      for (let i = 0; i < n; i++) {
        const x = p.x - ((n - 1) * 0.36) / 2 + i * 0.36;
        for (const side of [-1, 1]) out.push(new THREE.Matrix4().makeTranslation(x, p.y + 0.09, p.z + side * (d / 2 + 0.05)));
      }
    }
    return out;
  }, []);
  useLayoutEffect(() => {
    const m = ref.current!;
    items.forEach((mat, i) => m.setMatrixAt(i, mat));
    m.instanceMatrix.needsUpdate = true;
  }, [items]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} castShadow>
      <boxGeometry args={[0.13, 0.05, 0.2]} />
      <meshStandardMaterial color="#9aa7bb" metalness={0.9} roughness={0.28} />
    </instancedMesh>
  );
}

/** One datapath unit as a chip: coloured body, a darker die on top with the name and what it did, outline when lit. */
export function Chip({ unit, lit, level, selected, detail, analogy }: { unit: Unit; lit: Semantic | null; level: number; selected: boolean; detail: string | null; analogy?: string | null }) {
  const p = UNIT_POS[unit];
  const { x: w, z: d } = sizeOf(unit);
  const h = UNIT_SIZE.y;
  const base = GROUP_COLOR[UNIT_GROUP[unit]];
  const kind = KIND[unit] ?? "box";
  const shapeW = kind === "mux" ? w * 0.72 : w;
  const body = useMemo(() => chipGeometry(kind, w, h, d), [kind, w, h, d]);
  const die = useMemo(() => chipGeometry(kind, w, 0.05, d, 0.2), [kind, w, d]);
  const hull = useMemo(() => (kind === "box" ? roundedBox(w + 0.14, h + 0.1, d + 0.14, 0.18, 3) : body), [kind, body, w, h, d]);
  const hullScale: [number, number, number] = kind === "box" ? [1, 1, 1] : [1 + 0.16 / shapeW, 1.25, 1 + 0.16 / d];
  const labelW = kind === "alu" ? shapeW * 0.8 : shapeW;
  const dieColor = useMemo(() => new THREE.Color(base).multiplyScalar(0.34), [base]);
  const emissive = lit ? color(lit) : "#000000";
  return (
    <group position={[p.x, p.y + h / 2, p.z]}>
      <mesh geometry={body} castShadow receiveShadow onClick={select(unit)} onPointerOver={hoverUnit(unit)} onPointerOut={hoverUnit(null)}>
        <meshPhysicalMaterial color={base} metalness={0.3} roughness={0.42} clearcoat={0.55} clearcoatRoughness={0.3} />
      </mesh>
      <mesh geometry={die} position={[0, h / 2 + 0.005, 0]} raycast={() => null}>
        <meshStandardMaterial color={dieColor} roughness={0.55} metalness={0.2} emissive={emissive} emissiveIntensity={lit ? 0.18 + 0.22 * level : 0} />
      </mesh>
      {(lit || selected) && (
        <mesh geometry={hull} scale={hullScale} raycast={() => null}>
          <meshBasicMaterial color={selected ? glow(SEMANTIC.current.color, 1.8) : glow(color(lit!), 1.4 + 0.5 * level)} side={THREE.BackSide} toneMapped={false} />
        </mesh>
      )}
      <FlatLabel text={(lit ? SEMANTIC[lit].symbol + " " : "") + UNIT_SHORT[unit]} position={[0, h / 2 + 0.04, detail ? -0.3 : 0]} height={0.62} maxWidth={labelW - 0.15} color={lit ? "#ffffff" : "#e6edf7"} />
      {detail && <FlatLabel text={detail} position={[0, h / 2 + 0.04, 0.4]} height={0.44} maxWidth={labelW - 0.15} color="#cfe0f7" mono />}
      {analogy && !detail && <FlatLabel text={analogy} position={[0, h / 2 + 0.04, d / 2 - 0.34]} height={0.26} maxWidth={labelW - 0.3} color="#aebfd6" />}
    </group>
  );
}

const shortHex = (v: number) => (v === 0 ? "0" : `0x${(v >>> 0).toString(16)}`);

/** The register file: a chip carrying a 8 x 4 board of registers, each with its name and value. */
export function RegisterFile({ view, record, selected, lit, idle = false }: { view: View; record: StepRecord | null; selected: number | null; lit: Semantic | null; idle?: boolean }) {
  const p = UNIT_POS.regfile;
  const { x: w, z: d } = sizeOf("regfile");
  const h = UNIT_SIZE.y;
  const pick = useRef<THREE.InstancedMesh>(null);
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 1280; c.height = 640;
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
  }, []);
  useEffect(() => () => tex.dispose(), [tex]);
  const reads = useMemo(() => new Set((record?.regReads ?? []).map((r) => r.reg)), [record]);
  const writes = useMemo(() => new Set((record?.regWrites ?? []).map((r) => r.reg)), [record]);
  const regs = view.state.regs;
  useLayoutEffect(() => {
    const c = tex.image as HTMLCanvasElement, g = c.getContext("2d")!;
    g.clearRect(0, 0, c.width, c.height);
    const S = 160;
    for (let i = 0; i < 32; i++) {
      const x = (i % 8) * S, y = Math.floor(i / 8) * S;
      const written = writes.has(i), read = reads.has(i) && !written;
      const bg = g.createLinearGradient(x, y, x, y + S);
      if (written) { bg.addColorStop(0, "#a8561a"); bg.addColorStop(1, "#7a3c10"); }
      else if (read) { bg.addColorStop(0, "#0f7aa8"); bg.addColorStop(1, "#0a5576"); }
      else { bg.addColorStop(0, "#1c2a3e"); bg.addColorStop(1, "#142031"); }
      g.fillStyle = bg; g.beginPath(); g.roundRect(x + 5, y + 5, S - 10, S - 10, 14); g.fill();
      if (i === selected) { g.strokeStyle = SEMANTIC.current.color; g.lineWidth = 8; g.beginPath(); g.roundRect(x + 7, y + 7, S - 14, S - 14, 12); g.stroke(); }
      g.textAlign = "center";
      g.fillStyle = written ? "#ffe3cc" : read ? "#d4f1ff" : "#9fb4d0";
      g.font = `700 52px ${FONT.mono}`;
      g.fillText(`${written ? "✎" : read ? "◂" : ""}${ABI_NAMES[i]}`, x + S / 2, y + 68);
      g.fillStyle = written || read ? "#ffffff" : "#6f829d";
      const value = idle ? "" : shortHex(regs[i]!);
      let size = 38;
      g.font = `600 ${size}px ${FONT.mono}`;
      while (size > 18 && g.measureText(value).width > S - 24) { size -= 2; g.font = `600 ${size}px ${FONT.mono}`; }
      g.fillText(value, x + S / 2, y + 120);
    }
    tex.needsUpdate = true;
  }, [tex, regs, reads, writes, selected, idle]);
  useLayoutEffect(() => {
    const m = pick.current!;
    const mat = new THREE.Matrix4();
    for (let i = 0; i < 32; i++) { const c = registerCell(i); mat.makeTranslation(c.x, c.y, c.z); m.setMatrixAt(i, mat); }
    m.instanceMatrix.needsUpdate = true;
  }, []);
  const body = useMemo(() => roundedBox(w, h, d, 0.16), [w, h, d]);
  const hull = useMemo(() => roundedBox(w + 0.14, h + 0.1, d + 0.14, 0.2, 3), [w, h, d]);
  return (
    <group>
      <group position={[p.x, p.y + h / 2, p.z]}>
        <mesh geometry={body} castShadow receiveShadow onClick={select("regfile")} onPointerOver={hoverUnit("regfile")} onPointerOut={hoverUnit(null)}>
          <meshPhysicalMaterial color={GROUP_COLOR.regs} metalness={0.3} roughness={0.42} clearcoat={0.55} clearcoatRoughness={0.3} />
        </mesh>
        {lit && <mesh geometry={hull} raycast={() => null}><meshBasicMaterial color={glow(color(lit), 1.6)} side={THREE.BackSide} toneMapped={false} /></mesh>}
      </group>
      <mesh position={[p.x, p.y + h + 0.012, p.z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4} raycast={() => null}>
        <planeGeometry args={[8 * CELL, 4 * CELL]} />
        <meshBasicMaterial map={tex} transparent toneMapped={false} depthWrite={false} />
      </mesh>
      <FlatLabel text="Registers" position={[p.x, p.y + h + 0.02, p.z - d / 2 + 0.18]} height={0.32} maxWidth={w} color="#bfe9ee" />
      <instancedMesh ref={pick} args={[undefined, undefined, 32]} onClick={(e) => { e.stopPropagation(); if (e.instanceId !== undefined) useApp.setState({ selection3d: { type: "register", reg: e.instanceId } }); }}
        onPointerOver={hover(true)} onPointerOut={hover(false)}>
        <boxGeometry args={[CELL * 0.95, 0.06, CELL * 0.95]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </instancedMesh>
    </group>
  );
}

/** The fixed wires of the datapath: dim tubes with rounded corners, plus a small pad at every end. */
export function Wires({ ambient = false }: { ambient?: boolean }) {
  const edges = useMemo(() => WIRE_EDGES.map(([a, b]) => ({ key: `${a}|${b}`, route: wireRoute(a, b) })), []);
  const pads = useMemo(() => {
    const seen = new Map<string, { x: number; y: number; z: number }>();
    for (const e of edges) for (const q of [e.route.points[0]!, e.route.points.at(-1)!]) seen.set(`${q.x.toFixed(2)},${q.z.toFixed(2)}`, q);
    return [...seen.values()];
  }, [edges]);
  return (
    <group>
      {edges.map((e) => (
        <mesh key={e.key} geometry={tubeFor(e.key, e.route.points, 0.05)}>
          <meshStandardMaterial color="#3d5273" emissive="#1c2c47" emissiveIntensity={0.7} roughness={0.45} metalness={0.4} />
        </mesh>
      ))}
      {ambient && edges.map((e, i) => <FlowOverlay key={e.key} id={e.key} points={e.route.points} phase={i * 0.37} />)}
      {pads.map((q, i) => (
        <mesh key={i} position={[q.x, q.y, q.z]}>
          <cylinderGeometry args={[0.13, 0.13, 0.05, 20]} />
          <meshStandardMaterial color="#6a7f9f" metalness={0.8} roughness={0.3} />
        </mesh>
      ))}
    </group>
  );
}

/** A faint stream of light running along a wire all the time: the board is "alive" even when paused. */
function FlowOverlay({ id, points, phase }: { id: string; points: { x: number; y: number; z: number }[]; phase: number }) {
  const length = useMemo(() => points.slice(1).reduce((n, q, i) => n + Math.hypot(q.x - points[i]!.x, q.z - points[i]!.z), 0), [points]);
  const map = useMemo(() => { const t = flowTexture().clone(); t.needsUpdate = true; t.repeat.set(Math.max(1, length / 2.4), 1); return t; }, [length]);
  useEffect(() => () => map.dispose(), [map]);
  useFrame(({ clock }) => { map.offset.x = -(clock.elapsedTime * 0.35 + phase) % 1; });
  return (
    <mesh geometry={tubeFor(`flow:${id}`, points.map((q) => ({ ...q, y: q.y + 0.01 })), 0.06)} raycast={() => null}>
      <meshBasicMaterial map={map} color="#7fd0ff" transparent opacity={0.85} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** The wires an instruction used, lit in the colour of what travelled. */
export function ActiveWires({ plan }: { plan: Animation[] }) {
  const lit = new Map<string, { from: Unit; to: Unit; semantic: Semantic }>();
  for (const a of plan) for (const f of a.flows) lit.set(`${f.from}>${f.to}`, { from: f.from, to: f.to, semantic: a.semantic });
  return (
    <group>
      {[...lit.entries()].map(([k, w]) => (
        <mesh key={k} geometry={tubeFor(`lit:${k}`, wireRoute(w.from, w.to).points.map((q) => ({ ...q, y: q.y + 0.03 })), 0.085)}>
          <meshBasicMaterial color={glow(color(w.semantic), 1.7)} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}


