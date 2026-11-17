// The fixed wires of the didactic datapath: orthogonal routes between units that run along the free corridors of
// the grid, so a wire never appears to pass through a unit it does not connect. Pure geometry.
import type { Unit } from "@itm/datapath-model";
import { CORRIDOR_X, LANE_Z, UNIT_GRID, UNIT_POS, type Vec3 } from "./layout";

export interface Route { points: Vec3[]; length: number }

/** Every connection the datapath model can draw a value on (each unordered pair once). */
export const WIRE_EDGES: readonly (readonly [Unit, Unit])[] = [
  ["pc", "imem"], ["imem", "control"], ["pc", "pcAdder"], ["pcAdder", "pcMux"], ["pcAdder", "wbMux"], ["pcAdder", "pc"],
  ["regfile", "alu"], ["regfile", "dmem"], ["regfile", "system"], ["immGen", "alu"], ["immGen", "branchAdder"],
  ["alu", "dmem"], ["alu", "branchUnit"], ["alu", "pcMux"], ["alu", "wbMux"], ["branchAdder", "pcMux"], ["branchUnit", "pcMux"],
  ["dmem", "wbMux"], ["wbMux", "regfile"], ["pcMux", "pc"],
];

const key = (a: Unit, b: Unit) => (a < b ? `${a}|${b}` : `${b}|${a}`);
/** A small, stable offset per connection so wires sharing a corridor run side by side instead of on top of each other. */
const OFFSETS = new Map<string, number>(WIRE_EDGES.map(([a, b], i) => [key(a, b), ((i % 5) - 2) * 0.16]));
const offsetOf = (a: Unit, b: Unit) => OFFSETS.get(key(a, b)) ?? 0;

const length = (pts: Vec3[]) => pts.slice(1).reduce((n, p, i) => n + Math.hypot(p.x - pts[i]!.x, p.z - pts[i]!.z), 0);

/** Removes repeated and collinear points (a route that degenerates into a straight line). */
function simplify(pts: Vec3[]): Vec3[] {
  const out: Vec3[] = [];
  for (const p of pts) {
    const last = out.at(-1);
    if (last && Math.abs(last.x - p.x) < 1e-9 && Math.abs(last.z - p.z) < 1e-9) continue;
    out.push(p);
    while (out.length >= 3) {
      const [a, b, c] = out.slice(-3) as [Vec3, Vec3, Vec3];
      const straight = (Math.abs(a.x - b.x) < 1e-9 && Math.abs(b.x - c.x) < 1e-9) || (Math.abs(a.z - b.z) < 1e-9 && Math.abs(b.z - c.z) < 1e-9);
      if (!straight) break;
      out.splice(-2, 1);
    }
  }
  return out;
}

const routes = new Map<string, Route>();

/** The route of the wire from `from` to `to` (the same wire, reversed, for the other direction). */
export function wireRoute(from: Unit, to: Unit): Route {
  const [ca, ra] = UNIT_GRID[from], [cb, rb] = UNIT_GRID[to];
  const k = `${from}>${to}`;
  const hit = routes.get(k);
  if (hit) return hit;
  const a = UNIT_POS[from], b = UNIT_POS[to];
  const off = offsetOf(from, to);
  const y = a.y + 0.04;
  const P = (x: number, z: number): Vec3 => ({ x, y, z });
  // Lane between two adjacent rows (or the lower one when the units share a row without being neighbours).
  const laneBetween = (r1: number, r2: number) => LANE_Z[Math.min(r1, r2, LANE_Z.length - 1)]! + off;
  let pts: Vec3[];
  if (ra === rb && Math.abs(ca - cb) === 1) {
    pts = [P(a.x, a.z), P(b.x, b.z)]; // neighbours on a row: straight
  } else if (ra === rb) {
    const lane = LANE_Z[Math.min(ra, LANE_Z.length - 1)]! + off; // same row, far apart: under the row
    pts = [P(a.x, a.z), P(a.x, lane), P(b.x, lane), P(b.x, b.z)];
  } else if (Math.abs(ra - rb) === 1) {
    const lane = laneBetween(ra, rb);
    pts = [P(a.x, a.z), P(a.x, lane), P(b.x, lane), P(b.x, b.z)];
  } else {
    // Two rows apart: go through the corridor next to the destination column, on the side facing the source.
    const gap = Math.max(0, Math.min(CORRIDOR_X.length - 1, cb > ca ? cb - 1 : cb)) ;
    const x = CORRIDOR_X[gap]! + off;
    const l1 = LANE_Z[0]! + off, l2 = LANE_Z[1]! + off;
    pts = ra < rb
      ? [P(a.x, a.z), P(a.x, l1), P(x, l1), P(x, l2), P(b.x, l2), P(b.x, b.z)]
      : [P(a.x, a.z), P(a.x, l2), P(x, l2), P(x, l1), P(b.x, l1), P(b.x, b.z)];
  }
  const points = simplify(pts);
  const route = { points, length: length(points) };
  routes.set(k, route);
  return route;
}

/** The point at fraction `t` (0..1) of the route's length. */
export function pointAt(route: Route, t: number): Vec3 {
  const want = Math.min(1, Math.max(0, t)) * route.length;
  let done = 0;
  for (let i = 1; i < route.points.length; i++) {
    const p = route.points[i - 1]!, q = route.points[i]!;
    const seg = Math.hypot(q.x - p.x, q.z - p.z);
    if (done + seg >= want || i === route.points.length - 1) {
      const f = seg === 0 ? 0 : (want - done) / seg;
      return { x: p.x + (q.x - p.x) * f, y: p.y, z: p.z + (q.z - p.z) * f };
    }
    done += seg;
  }
  return route.points[0]!;
}


