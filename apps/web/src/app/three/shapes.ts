// Shared geometry for the 3D scene: rounded boxes, rounded wire paths. Geometries are cached by shape and freed together.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { Vec3 } from "@itm/viz";

const boxes = new Map<string, THREE.BufferGeometry>();

/** A box with rounded edges, cached by size. */
export function roundedBox(w: number, h: number, d: number, radius = 0.12, segments = 4): THREE.BufferGeometry {
  const key = [w, h, d, radius, segments].map((n) => n.toFixed(3)).join("|");
  let g = boxes.get(key);
  if (!g) { g = new RoundedBoxGeometry(w, h, d, segments, Math.min(radius, Math.min(w, h, d) / 2 - 0.001)); boxes.set(key, g); }
  return g;
}

export type ChipKind = "box" | "alu" | "mux" | "adder";
const chips = new Map<string, THREE.BufferGeometry>();

/**
 * The body of a chip, shaped like its symbol in a textbook datapath: a trapezoid with a notch for the ALU, a narrow
 * trapezoid for a multiplexer, a pill for an adder, a plain box for the rest. `inset` shrinks it (for the die on top).
 */
export function chipGeometry(kind: ChipKind, w: number, h: number, d: number, inset = 0): THREE.BufferGeometry {
  const W = (kind === "mux" ? w * 0.72 : w) - 2 * inset, D = d - 2 * inset;
  if (kind === "box") return roundedBox(W, h, D, inset > 0 ? 0.07 : 0.14, inset > 0 ? 3 : 4);
  if (kind === "adder") return roundedBox(W, h, D, Math.min(W, D) * 0.45, 6);
  const key = [kind, W, h, D].map((n) => (typeof n === "number" ? n.toFixed(3) : n)).join("|");
  let g = chips.get(key);
  if (!g) {
    const s = new THREE.Shape();
    const near = D * (kind === "alu" ? 0.3 : 0.32);
    s.moveTo(-W / 2, -D / 2);
    s.lineTo(W / 2, -near);
    s.lineTo(W / 2, near);
    s.lineTo(-W / 2, D / 2);
    if (kind === "alu") { s.lineTo(-W / 2, D * 0.12); s.lineTo(-W * 0.3, 0); s.lineTo(-W / 2, -D * 0.12); }
    s.closePath();
    const bevel = Math.min(0.08, h / 4);
    g = new THREE.ExtrudeGeometry(s, { depth: Math.max(0.01, h - 2 * bevel), bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.08, bevelSegments: 3, curveSegments: 6 });
    g.rotateX(-Math.PI / 2);
    g.computeBoundingBox();
    const c = g.boundingBox!.getCenter(new THREE.Vector3());
    g.translate(-c.x, -c.y, -c.z);
    chips.set(key, g);
  }
  return g;
}

/** A polyline with its corners rounded by `radius`, as a curve a tube can follow. */
export function roundedPath(points: Vec3[], radius: number): THREE.CurvePath<THREE.Vector3> {
  const path = new THREE.CurvePath<THREE.Vector3>();
  const P = points.map((p) => new THREE.Vector3(p.x, p.y, p.z));
  let cursor = P[0]!.clone();
  for (let i = 1; i < P.length - 1; i++) {
    const prev = P[i - 1]!, at = P[i]!, next = P[i + 1]!;
    const a = at.clone().sub(prev), b = next.clone().sub(at);
    const r = Math.min(radius, a.length() / 2, b.length() / 2);
    const start = at.clone().sub(a.normalize().multiplyScalar(r)), end = at.clone().add(b.normalize().multiplyScalar(r));
    if (cursor.distanceTo(start) > 1e-6) path.add(new THREE.LineCurve3(cursor.clone(), start));
    path.add(new THREE.QuadraticBezierCurve3(start, at.clone(), end));
    cursor = end;
  }
  const last = P[P.length - 1]!;
  if (cursor.distanceTo(last) > 1e-6) path.add(new THREE.LineCurve3(cursor.clone(), last));
  return path;
}

const tubes = new Map<string, THREE.BufferGeometry>();

/** A tube along a rounded path, cached by key. */
export function tubeFor(key: string, points: Vec3[], radius: number): THREE.BufferGeometry {
  let g = tubes.get(key);
  if (!g) {
    const path = roundedPath(points, 0.45);
    g = new THREE.TubeGeometry(path, Math.max(24, points.length * 24), radius, 8, false);
    tubes.set(key, g);
  }
  return g;
}

export function disposeShapes(): void {
  for (const g of boxes.values()) g.dispose();
  for (const g of tubes.values()) g.dispose();
  for (const g of chips.values()) g.dispose();
  boxes.clear(); tubes.clear(); chips.clear();
}
