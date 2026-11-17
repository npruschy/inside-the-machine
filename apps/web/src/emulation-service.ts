// The emulation worker's logic, independent of postMessage so it can be tested in Node. It owns the
// TraceSession and answers serialisable requests; predicates are data (StepQuery), never functions.
import { functionAt, makeStackChecker, type DebugInfoResult } from "@itm/debuginfo";
import type { StopReason } from "@itm/emulator";
import {
  TraceSession, applyFrameEvent, didacticNotes, isUnavailable,
  type ControlKind, type DebugInfo, type HeapBlock, type MaybeAvailable, type MemoryUsage, type MemoryWarning,
  type SourceLoc, type StateView, type StepRecord, type TraceConfig,
} from "@itm/trace";
import { inspectGlobalsAt, inspectStack, type StackEntry } from "./inspect";
import { LineMap } from "./line-map";

export type StepQuery =
  | { kind: "pc"; pcs: number[] }
  | { kind: "line"; line: number }
  | { kind: "control"; control: ControlKind }
  | { kind: "syscall"; number?: number }
  | { kind: "trap" }
  /** Watchpoint: an instruction or a syscall writes any byte of [addr, addr + size). */
  | { kind: "memWrite"; addr: number; size: number }
  /** Entering any line of the user's code (C-line stepping); `maxDepth` limits the call depth (step over). */
  | { kind: "lineChange"; maxDepth?: number }
  /** Entering any of these lines (line breakpoints). */
  | { kind: "lines"; lines: number[] }
  /** An instruction (or a system call) writes register `reg`. */
  | { kind: "regWrite"; reg: number }
  /** An instruction of the user's own code (it has a source line); library and start-up code do not match. */
  | { kind: "userCode" }
  /** An instruction reads or writes any byte of [addr, addr + size) (system calls that fill buffers count as writes). */
  | { kind: "memAccess"; addr: number; size: number };

export type EmuRequest =
  | { op: "load"; elf: Uint8Array; debugInfo: MaybeAvailable<DebugInfo>; config?: Partial<TraceConfig> }
  | { op: "extend"; maxSteps?: number }
  | { op: "feedInput"; bytes: Uint8Array }
  | { op: "closeInput" }
  | { op: "getState"; step: number }
  | { op: "getRecords"; from: number; to: number }
  | { op: "findNext"; from: number; query: StepQuery }
  | { op: "findPrev"; before: number; query: StepQuery }
  | { op: "runUntil"; query: StepQuery; maxSteps?: number }
  | { op: "stack"; step: number }
  | { op: "globals"; step: number }
  | { op: "heap"; step: number }
  | { op: "output"; step: number }
  | { op: "readMemory"; step: number; addr: number; length: number }
  | { op: "summary" }
  | { op: "view"; step: number }
  /** Markers for the timeline, aggregated into `buckets` equal slices of the recording. */
  | { op: "timeline"; buckets: number }
  /** What differs between the states before step `a` and before step `b`. */
  | { op: "diff"; a: number; b: number }
  /** Moves to the next/previous match; forward searches extend the live run when needed. */
  | { op: "locate"; from: number; query: StepQuery; direction: "forward" | "backward" }
  /**
   * Runs forward from `from` until `query` matches (null: no breakpoints), extending the live run by at most
   * `maxSteps` instructions, so that a long run is a sequence of short requests the UI can pause between.
   */
  | { op: "advance"; from: number; query: StepQuery | null; maxSteps: number };

export interface AdvanceResult {
  step: number;
  /** found: `step` matched; end: the program stopped; budget: maxSteps ran out; input: it waits for stdin. */
  reason: "found" | "end" | "budget" | "input";
}

/** Everything the 2D panels show for one step, in one round trip. */
export interface View {
  step: number;
  frontier: number;
  stop: StopReason;
  finished: boolean;
  state: StateView;
  /** The instruction that just executed (step - 1), if any, and the one about to execute (step). */
  previous: RecordWithNotes | null;
  next: RecordWithNotes | null;
  line: number | null;
  depth: number;
  stack: StackEntry[];
  globals: ReturnType<typeof inspectGlobalsAt>;
  heap: { live: HeapBlock[]; freed: HeapBlock[] };
  output: { stdout: string; stderr: string };
  warnings: MemoryWarning[];
  trap: { step: number; explanation: string; kind: string } | null;
}

export interface Timeline {
  frontier: number;
  /** Steps per bucket. */
  width: number;
  calls: number[]; returns: number[]; syscalls: number[]; traps: number[]; checkpoints: number[];
  /** Name of the first function called in each bucket ("" when none). */
  firstCall: string[];
}

export interface StateDiff {
  a: number; b: number;
  regs: { reg: number; a: number; b: number }[];
  /** Contiguous byte ranges whose contents differ between the two states. */
  memory: { addr: number; length: number; a: number[]; b: number[] }[];
  /** More recorded writes than were examined: the memory list may be incomplete. */
  truncated: boolean;
  heapAllocated: HeapBlock[];
  heapFreed: HeapBlock[];
}

export interface Summary {
  frontier: number;
  stop: StopReason;
  finished: boolean;
  warnings: MemoryWarning[];
  checkpoints: number;
  memory: MemoryUsage;
}

export interface RecordWithNotes extends StepRecord { notes: { kind: string; text: string }[] }

/** Binary-searchable line table lookup: address -> source location. */
function lineLookup(info: DebugInfoResult): (pc: number) => SourceLoc | null {
  const rows = info.lineTable;
  return (pc) => {
    let lo = 0, hi = rows.length - 1, best = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (rows[mid]!.address <= pc) { best = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const r = rows[best];
    if (!r || r.endSequence || !functionAt(info, pc)) return null;
    return { file: r.file, line: r.line, column: r.column };
  };
}

export class EmulationService {
  private session: TraceSession | null = null;
  private info: DebugInfoResult | null = null;
  private lineMap: LineMap | null = null;

  handle(req: EmuRequest): unknown {
    if (req.op === "load") return this.load(req);
    const s = this.session;
    if (!s) throw new Error("no program loaded");
    switch (req.op) {
      case "extend": return s.extend(req.maxSteps);
      case "feedInput": s.feedInput(req.bytes); return null;
      case "closeInput": s.closeInput(); return null;
      case "getState": return s.stateAt(req.step) satisfies StateView;
      case "getRecords": return s.getRecords(req.from, req.to).map((r): RecordWithNotes => ({ ...r, notes: didacticNotes(r) }));
      case "findNext": return this.find(req.from, req.query);
      case "findPrev": return this.findPrev(req.before, req.query);
      case "runUntil": return this.runUntil(req.query, req.maxSteps);
      case "stack": return this.info ? inspectStack(s, this.info, req.step) : s.framesAt(req.step).map((frame): StackEntry => ({ frame, view: null }));
      case "globals": return this.info ? inspectGlobalsAt(s, this.info, req.step) : [];
      case "heap": return { live: s.liveBlocksAt(req.step), freed: s.freedBlocksAt(req.step) } satisfies { live: HeapBlock[]; freed: HeapBlock[] };
      case "output": return { stdout: s.outputAt(req.step, 1), stderr: s.outputAt(req.step, 2) };
      case "readMemory": return s.readMemory(req.step, req.addr, req.length);
      case "summary": return this.summary();
      case "view": return this.view(req.step);
      case "timeline": return this.timeline(req.buckets);
      case "diff": return this.diff(req.a, req.b);
      case "advance": return this.advance(req.from, req.query, req.maxSteps);
      case "locate": return req.direction === "forward" ? this.locateForward(req.from, req.query) : this.findPrev(req.from, req.query);
    }
  }

  private timeline(buckets: number): Timeline {
    const s = this.session!;
    const n = Math.max(1, Math.floor(buckets));
    const width = Math.max(1, Math.ceil(s.frontier / n));
    const zeros = () => new Array<number>(n).fill(0);
    const t: Timeline = { frontier: s.frontier, width, calls: zeros(), returns: zeros(), syscalls: zeros(), traps: zeros(), checkpoints: zeros(), firstCall: new Array<string>(n).fill("") };
    const at = (step: number) => Math.min(n - 1, Math.floor(step / width));
    for (const e of s.frameEvents) {
      const i = at(e.step);
      if (e.kind === "call") { t.calls[i]!++; if (!t.firstCall[i]) t.firstCall[i] = e.frame.function; } else t.returns[i]!++;
    }
    for (const e of s.syscalls) t.syscalls[at(e.step)]!++;
    for (const e of s.traps) t.traps[at(e.step)]!++;
    for (const c of s.checkpointSteps) t.checkpoints[at(c)]!++;
    return t;
  }

  private diff(a: number, b: number): StateDiff {
    const s = this.session!;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const ra = s.stateAt(a).regs, rb = s.stateAt(b).regs;
    const regs = Array.from(ra, (v, reg) => ({ reg, a: v, b: rb[reg]! })).filter((r) => r.a !== r.b);
    // Candidate bytes: everything written between the two steps (cap on the records examined and on the ranges kept).
    const LIMIT = 200_000, MAX_RANGES = 64, MAX_LEN = 256;
    const examined = Math.min(hi, lo + LIMIT);
    const spans: [number, number][] = [];
    const batch = Math.min(20_000, 2 * s.config.windowRadius);
    for (let from = lo; from < examined; from += batch) {
      for (const r of s.getRecords(from, Math.min(examined, from + batch))) {
        for (const w of r.memWrites) spans.push([w.addr >>> 0, w.size]);
        if (r.syscall?.memWrite) spans.push([r.syscall.memWrite.addr >>> 0, r.syscall.memWrite.newBytes.length]);
        const brk = r.syscall?.brk;
        if (brk && brk.mappedAfter < brk.mappedBefore) spans.push([brk.mappedAfter, brk.mappedBefore - brk.mappedAfter]);
      }
    }
    spans.sort((x, y) => x[0] - y[0]);
    const merged: [number, number][] = [];
    for (const [addr, len] of spans) {
      const last = merged.at(-1);
      if (last && addr <= last[0] + last[1]) last[1] = Math.max(last[1], addr + len - last[0]); else merged.push([addr, len]);
    }
    const kept = merged.slice(0, MAX_RANGES).map(([addr, len]): [number, number] => [addr, Math.min(len, MAX_LEN)]);
    const before = kept.map(([addr, len]) => Array.from(s.readMemory(a, addr, len)));
    const after = kept.map(([addr, len]) => Array.from(s.readMemory(b, addr, len)));
    const memory: StateDiff["memory"] = [];
    kept.forEach(([addr, len], i) => {
      // Narrow each candidate range to the bytes that really differ.
      let first = -1, last = -1;
      for (let k = 0; k < len; k++) if (before[i]![k] !== after[i]![k]) { if (first < 0) first = k; last = k; }
      if (first >= 0) memory.push({ addr: addr + first, length: last - first + 1, a: before[i]!.slice(first, last + 1), b: after[i]!.slice(first, last + 1) });
    });
    const liveA = new Map(s.liveBlocksAt(a).map((x) => [x.id, x])), liveB = new Map(s.liveBlocksAt(b).map((x) => [x.id, x]));
    return {
      a, b, regs, memory, truncated: hi > examined || merged.length > MAX_RANGES || merged.some(([, len]) => len > MAX_LEN),
      heapAllocated: [...liveB.values()].filter((x) => !liveA.has(x.id)),
      heapFreed: [...liveA.values()].filter((x) => !liveB.has(x.id)),
    };
  }

  private view(step: number): View {
    const s = this.session!;
    const rec = (k: number): RecordWithNotes | null => {
      if (k < 0 || k >= s.frontier) return null;
      const r = s.getRecords(k, k + 1)[0]!;
      return { ...r, notes: didacticNotes(r) };
    };
    const previous = rec(step - 1), next = rec(step);
    const state = s.stateAt(step);
    const trapEvent = s.traps.find((t) => t.step === step - 1) ?? null;
    return {
      step, frontier: s.frontier, stop: s.frontierStop, finished: s.finished, state, previous, next,
      line: this.lineMap ? this.lineMap.at(state.pc) || null : null,
      depth: s.framesAt(step).length,
      stack: this.info ? inspectStack(s, this.info, step) : s.framesAt(step).map((frame): StackEntry => ({ frame, view: null })),
      globals: this.info ? inspectGlobalsAt(s, this.info, step) : [],
      heap: { live: s.liveBlocksAt(step), freed: s.freedBlocksAt(step) },
      output: { stdout: s.outputAt(step, 1), stderr: s.outputAt(step, 2) },
      warnings: s.warningsBefore(step),
      trap: trapEvent && step === s.frontier ? { step: trapEvent.step, explanation: trapEvent.trap.explanation, kind: trapEvent.trap.kind } : null,
    };
  }

  private advance(from: number, q: StepQuery | null, maxSteps: number): AdvanceResult {
    const s = this.session!;
    if (q) {
      const hit = this.find(from, q);
      if (hit >= 0) return { step: hit, reason: "found" };
    }
    for (let budget = maxSteps; budget > 0 && !s.finished;) {
      const before = s.frontier;
      const stop = s.extend(Math.min(budget, 250_000));
      budget -= s.frontier - before;
      if (q) {
        const hit = this.find(Math.max(from, before), q);
        if (hit >= 0) return { step: hit, reason: "found" };
      }
      if (stop === "waiting-input") return { step: s.frontier, reason: "input" };
      if (s.frontier === before) break;
    }
    return { step: s.frontier, reason: s.finished ? "end" : "budget" };
  }

  /** Next match after `from`, extending the live recording in chunks when the recorded part has none. */
  private locateForward(from: number, q: StepQuery): number {
    const s = this.session!;
    for (;;) {
      const hit = this.find(from, q);
      if (hit >= 0) return hit;
      if (s.finished) return -1;
      const before = s.frontier;
      const stop = s.extend(1_000_000);
      if (s.frontier === before || stop === "waiting-input") return this.find(from, q);
    }
  }

  private load(req: Extract<EmuRequest, { op: "load" }>): Summary {
    this.info = isUnavailable(req.debugInfo) ? null : (req.debugInfo as DebugInfoResult);
    const info = this.info;
    this.lineMap = info ? new LineMap(info) : null;
    const starts = new Set(info?.functions.map((f) => f.lowPc) ?? []);
    this.session = new TraceSession(req.elf, info ? {
      lineAt: lineLookup(info),
      functionStartAt: (pc) => (starts.has(pc) ? pc : null),
      checkAccess: makeStackChecker(info),
    } : {}, req.config);
    return this.summary();
  }

  private summary(): Summary {
    const s = this.session!;
    return { frontier: s.frontier, stop: s.frontierStop, finished: s.finished, warnings: s.warnings, checkpoints: s.checkpointCount, memory: s.memoryUsage() };
  }

  /**
   * First step in [from, to) that ENTERS `line`: its instruction belongs to the line and the previous one does
   * not. Each iteration of a loop written on one line is an entry (control comes back from another line).
   */
  /** First step in [from, to) whose instruction belongs to the user's code; without debug information, every instruction does. */
  private scanUser(from: number, to: number): number {
    const s = this.session!, map = this.lineMap;
    if (!map) return from < to ? from : -1;
    for (const [start, end, base] of s.flow.segments(from, to)) {
      for (let k = start, pc = base; k < end; k++, pc += 4) if (map.at(pc) > 0) return k;
    }
    return -1;
  }

  private lineEntry(from: number, to: number, line: number): number {
    const s = this.session!, map = this.lineMap;
    if (!map) throw new Error("line queries need debug information");
    let prev = from > 0 ? map.at(s.pcAt(from - 1)) : 0;
    for (const [start, end, base] of s.flow.segments(from, to)) {
      for (let k = start, pc = base; k < end; k++, pc += 4) {
        const l = map.at(pc);
        if (l === line && prev !== line) return k;
        prev = l;
      }
    }
    return -1;
  }

  /**
   * First step in [from, to) that enters a user line accepted by `accept`, tracking the call depth: a line is
   * entered when it differs from the last user line seen in the same activation, so returning from a call into
   * the middle of a line is not a new entry (as in a debugger's "next"/"step"). With `maxDepth`, steps deeper in
   * the call stack are skipped (step over / step out).
   */
  private scanLines(from: number, to: number, accept: (line: number) => boolean, maxDepth?: number): number {
    const s = this.session!, map = this.lineMap;
    if (!map) throw new Error("line queries need debug information");
    const stack = s.framesAt(from), events = s.frameEvents;
    let e = 0;
    while (e < events.length && events[e]!.step < from) e++;
    // Last user line seen per activation (index = depth). Returning into the caller resumes its entry.
    const last: number[] = new Array<number>(stack.length + 1).fill(0);
    if (from > 0) {
      const before = events[e - 1];
      last[stack.length] = before?.step === from - 1
        ? (before.kind === "return" ? map.stopLine(s.pcAt(from)) : 0)
        : map.stopLine(s.pcAt(from - 1));
    }
    for (const [start, end, base] of s.flow.segments(from, to)) {
      for (let k = start, pc = base; k < end; k++, pc += 4) {
        if (e < events.length && events[e]!.step < k) {
          for (; e < events.length && events[e]!.step < k; e++) applyFrameEvent(stack, events[e]!);
          if (last.length > stack.length + 1) last.length = stack.length + 1;
          while (last.length < stack.length + 1) last.push(0);
        }
        const depth = stack.length, l = map.stopLine(pc);
        if (l === 0 || l === last[depth]) continue;
        last[depth] = l;
        if (accept(l) && (maxDepth === undefined || depth <= maxDepth)) return k;
      }
    }
    return -1;
  }

  private pcsOf(q: StepQuery): Set<number> | null {
    return q.kind === "pc" ? new Set(q.pcs) : null;
  }

  private matches(q: StepQuery): (r: StepRecord) => boolean {
    switch (q.kind) {
      case "control": return (r) => r.control === q.control;
      case "syscall": return (r) => r.syscall !== null && (q.number === undefined || r.syscall.number === q.number);
      case "trap": return (r) => r.trap !== null;
      case "regWrite": return (r) => r.regWrites.some((w) => w.reg === q.reg);
      case "memAccess": return (r) => {
        const hit = (a: number, n: number) => a < q.addr + q.size && q.addr < a + n;
        return r.memReads.some((m) => hit(m.addr, m.size)) || r.memWrites.some((m) => hit(m.addr, m.size)) ||
          (r.syscall?.memWrite != null && hit(r.syscall.memWrite.addr, r.syscall.memWrite.newBytes.length));
      };
      case "memWrite": return (r) =>
        r.memWrites.some((w) => w.addr < q.addr + q.size && q.addr < w.addr + w.size) ||
        (r.syscall?.memWrite != null && r.syscall.memWrite.addr < q.addr + q.size && q.addr < r.syscall.memWrite.addr + r.syscall.memWrite.newBytes.length);
      default: return () => false;
    }
  }

  private find(from: number, q: StepQuery): number {
    const s = this.session!;
    if (q.kind === "line") return this.lineEntry(from, s.frontier, q.line);
    if (q.kind === "lineChange") return this.scanLines(from, s.frontier, () => true, q.maxDepth);
    if (q.kind === "lines") { const set = new Set(q.lines); return this.scanLines(from, s.frontier, (l) => set.has(l)); }
    if (q.kind === "userCode") return this.scanUser(from, s.frontier);
    const pcs = this.pcsOf(q);
    return pcs ? s.findNextPc(from, pcs) : s.findNext(from, this.matches(q), s.frontier - from);
  }

  private findPrev(before: number, q: StepQuery): number {
    const s = this.session!;
    if (q.kind === "line" || q.kind === "lineChange" || q.kind === "lines" || q.kind === "userCode") {
      // Scan backwards in growing windows: the last entry before `before`.
      for (let span = 4096; ; span *= 4) {
        const from = Math.max(0, before - span);
        let found = -1;
        for (let k = this.find(from, q); k >= 0 && k < before; k = this.find(k + 1, q)) found = k;
        if (found >= 0 || from === 0) return found;
      }
    }
    const pcs = this.pcsOf(q);
    if (pcs) return s.findPrevPc(before, pcs);
    let found = -1;
    for (let k = s.findNext(0, this.matches(q), before); k >= 0 && k < before; k = s.findNext(k + 1, this.matches(q), before - k - 1)) found = k;
    return found;
  }

  /** Extends the live run until the query matches (or the program stops); returns the matching step or -1. */
  private runUntil(q: StepQuery, maxSteps = Number.MAX_SAFE_INTEGER): number {
    const s = this.session!;
    const pcs = this.pcsOf(q);
    if (pcs) return s.runUntilPc(pcs);
    const start = s.frontier;
    if (q.kind === "line" && !this.lineMap) throw new Error("line queries need debug information");
    for (let budget = maxSteps; budget > 0;) {
      const before = s.frontier;
      const stop = s.extend(Math.min(budget, 1_000_000));
      budget -= s.frontier - before;
      const hit = this.find(Math.max(start, before), q);
      if (hit >= 0 && hit < s.frontier) return hit;
      if (stop !== "running" || s.frontier === before) return -1;
    }
    return -1;
  }
}
