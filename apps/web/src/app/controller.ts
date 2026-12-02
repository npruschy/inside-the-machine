// The debugger controller: turns UI commands into requests to the compile and emulation workers and keeps the
// store up to date. It does not depend on React, so it is tested in Node with in-process workers.
import { parseElf } from "@itm/emulator";
import { DEFAULT_LIMITS, ToolchainClient, type Limits, type WorkerLike } from "@itm/toolchain";
import { isUnavailable, type ElfBundle, type OptimizationPass } from "@itm/trace";
import { buildIndex, link, type SourceRange } from "@itm/viz";
import { buildFailure, type BuildOutcome } from "../bundle";
import { EmulationClient } from "../emulation-client";
import type { AdvanceResult, RecordWithNotes, StateDiff, StepQuery, Timeline, View } from "../emulation-service";
import { datapathEvents } from "@itm/datapath-model";
import { LineMap } from "../line-map";
import type { StackEntry } from "../inspect";
import { walkLength } from "./three/walk";
import { set, useApp, type CodeRange, type Program } from "./store";

export interface FinalSummary {
  exitCode: number | null; trap: string | null; stdout: string; stderr: string;
  functions: { name: string; vars: { name: string; type: string; text: string }[] }[];
  heapLive: number; heapEver: number; steps: number;
}

export const SPEEDS = [
  { label: "Slow", delayMs: 700 },
  { label: "Normal", delayMs: 250 },
  { label: "Fast", delayMs: 50 },
  { label: "Maximum", delayMs: 0 },
] as const;

/** Instructions per request while running: short enough to pause promptly, long enough to be fast. */
/** Skipping at least this many instructions of library code in one step asks the student first. */
const LIBRARY_PROMPT_MIN = 8;
const CHUNK = 400_000;
/** Lines a "Run" shows one by one at Slow/Normal/Fast speed before it continues at full speed. */
const ANIMATED_RUN_LINES = 40;

export interface ControllerOptions {
  compilerWorker: () => WorkerLike;
  emulationWorker: () => WorkerLike;
  limits?: Limits;
  /** Absolute URL of the compiler assets directory. */
  assetBase?: string;
  /** Waits between animation frames of a slow run (replaced by an immediate resolve in tests). */
  sleep?: (ms: number) => Promise<void>;
}

const mb = (n: number) => (n / 1048576).toFixed(1);

/** Function ranges from the ELF symbol table, refined by the exact DWARF ranges of the user's functions. */
function functionRanges(bundle: ElfBundle): CodeRange[] {
  const text = bundle.memoryLayout.regions.find((r) => r.name === "text");
  const syms = [...parseElf(bundle.elf).symbols]
    .filter(([name, addr]) => !name.startsWith(".L") && !name.startsWith("$") && text && addr >= text.start && addr < text.end)
    .sort((a, b) => a[1] - b[1]);
  const ranges: CodeRange[] = [];
  syms.forEach(([name, start], i) => {
    const end = syms.slice(i + 1).find(([, a]) => a > start)?.[1] ?? text!.end;
    if (!ranges.some((r) => r.start === start)) ranges.push({ name, start, end });
  });
  if (!isUnavailable(bundle.debugInfo)) {
    for (const f of bundle.debugInfo.functions) {
      const r = ranges.find((x) => x.start === f.lowPc);
      if (r) r.end = f.highPc;
    }
  }
  return ranges;
}

function compilerIndexOf(source: string, b: ElfBundle) {
  const ok = <T>(v: T | { available: false; reason: string }): T | null => (isUnavailable(v as never) ? null : (v as T));
  const debug = ok(b.debugInfo);
  return buildIndex({
    source, tokens: ok(b.stages.tokens), ast: ok(b.stages.ast), llvmIr: ok(b.stages.llvmIr), assembly: ok(b.stages.assembly),
    instructions: ok(b.stages.disassembly), lineTable: debug?.lineTable ?? null, functions: debug?.functions ?? null,
  });
}

export function makeProgram(bundle: ElfBundle, startStep = 0): Program {
  const disassembly = isUnavailable(bundle.stages.disassembly) ? [] : bundle.stages.disassembly;
  const lines = isUnavailable(bundle.debugInfo) ? null : new LineMap(bundle.debugInfo);
  const byAddress = new Map(disassembly.map((d, i) => [d.address, i]));
  const lineAddresses = new Map<number, number[]>();
  if (lines) {
    for (const d of disassembly) {
      const l = lines.at(d.address);
      if (l > 0) (lineAddresses.get(l) ?? lineAddresses.set(l, []).get(l)!).push(d.address);
    }
  }
  return { bundle, lines, disassembly, byAddress, functions: functionRanges(bundle), lineAddresses, startStep };
}

export class Controller {
  private readonly compiler: ToolchainClient<BuildOutcome>;
  private emu: EmulationClient | null = null;
  /** The emulation worker holds the current program (false while compiling a new one). */
  private loaded = false;
  /** Incremented to cancel the current run or seek at its next chunk. */
  private token = 0;
  /** What to do once the program receives the input it is waiting for. */
  private resume: (() => Promise<void>) | null = null;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ControllerOptions) {
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.compiler = new ToolchainClient<BuildOutcome>(options.compilerWorker, {
      failure: buildFailure,
      limits: options.limits ?? DEFAULT_LIMITS,
      assetBase: options.assetBase,
      events: {
        onProgress: (m) => this.compilerStatus({
          progress: { loaded: m.loaded, total: m.total, asset: m.asset, fromCache: m.fromCache },
          message: `${m.fromCache ? "Reading from the local cache" : "Downloading"} ${m.asset}: ${mb(m.loaded)} / ${mb(m.total)} MB`,
        }),
        onReady: (loadMs) => this.compilerStatus({ loadMs: Math.round(loadMs) }),
        onStatus: (phase, detail) => {
          if (phase === "loading") this.compilerStatus({ phase, message: "Loading the compiler…", tone: "" });
          else if (phase === "ready") this.compilerStatus({ phase, progress: null, ...(useApp.getState().compiler.phase === "compiling" ? {} : { message: "Compiler ready", tone: "ok" }) });
          else if (phase === "compiling") this.compilerStatus({ phase, message: "Compiling…", tone: "" });
          else if (phase === "error") this.compilerStatus({ phase, progress: null, message: detail ?? "Could not load the compiler.", tone: "bad" });
          else this.compilerStatus({ phase, message: `${detail ?? "Restarting the compiler"}; the compiler is reloading…`, tone: "bad" });
        },
      },
    });
  }

  private compilerStatus(patch: Partial<ReturnType<typeof useApp.getState>["compiler"]>): void {
    set({ compiler: { ...useApp.getState().compiler, ...patch } });
  }

  /** Preloads both workers so compiling and stepping do not trigger a network request. */
  start(): Promise<void> {
    if (!this.emu) {
      try { this.emu = this.makeEmulator(); } catch { /* Allow the compiler and editor to work independently. */ }
    }
    return this.compiler.start();
  }

  cancelCompile(): void {
    this.compiler.cancel();
  }

  setSource(source: string): void {
    const { build, builtSource } = useApp.getState();
    set({ source, stale: build?.ok === true && source !== builtSource, linked: null });
  }

  /** Compiles the editor's program and, if it builds, loads it and stops at its first line. */
  async compileAndExplore(opts: { workspace?: "story" | "tour" } = {}): Promise<BuildOutcome> {
    const before = useApp.getState();
    if (before.compiler.phase !== "ready" || before.busy) return buildFailure("Wait until the compiler and emulator are ready.");
    this.pause();
    this.resume = null;
    this.pendingSeek = null;
    this.walkLibrary = false;
    set({ busy: true, workspace: opts.workspace ?? "story", chapter: 0, tour: null });
    this.loaded = false;
    this.timelineFrontier = -1;
    set({
      build: null, program: null, view: null, error: null, waitingInput: false, inputEcho: "", selectedAddress: null, stale: false,
      compilerIndex: null, linked: null, optimization: { status: "idle" }, timeline: null, mark: null, diff: null, selection3d: null,
    });
    const source = useApp.getState().source;
    const out = await this.compiler.compile(source);
    const r = out.compile;
    const failed = r.explanations.length > 0 && r.stage === "compile" && r.rawLog === "" ? r.explanations[0]! : `The ${r.stage} stage failed`;
    this.compilerStatus(out.ok
      ? { message: `Compiled · ${(out.bundle.elf.length / 1024).toFixed(1)} KB`, tone: "ok" }
      : { message: failed, tone: "bad" });
    set({ build: out });
    if (out.ok) {
      set({ builtSource: source, stale: useApp.getState().source !== source });
      try {
        set({ compilerIndex: compilerIndexOf(source, out.bundle) });
        await this.load(out.bundle);
      } catch (e) {
        set({ error: `Could not explore the compiled program: ${(e as Error).message}` });
      }
    }
    set({ busy: false });
    return out;
  }

  /** Loads an example program into the editor, compiles it for real and opens the execution view. */
  async openExample(source: string, opts: { mode?: "beginner" | "intermediate" | "advanced"; story?: boolean } = {}): Promise<void> {
    this.setSource(source);
    if (opts.mode) set({ mode: opts.mode });
    await this.compileAndExplore();
  }

  /**
   * The components tour: a separate mode with only the virtual world and the tour of its parts (no editor, no player,
   * no other views). It loads the example program so the machine has something to show.
   */
  async startTour(source: string): Promise<void> {
    set({ source, mode: "beginner", workspace: "tour", parts: 0, tourFrom: "story", camera: "general", autoplay: false, walk: null });
    const out = await this.compileAndExplore({ workspace: "tour" });
    if (out.ok) set({ workspace: "tour", parts: 0, camera: "general" });
  }

  /** The end of the story: leave the compiler behind and run the program on the CPU, with a short guided tour. */
  runOnCpu(): void {
    set({ workspace: "world", tour: 0, parts: null, autoplay: false });
  }

  /** Explores a range of the compiled source (UTF-8 byte offsets) in every compiler stage. */
  selectSource(range: SourceRange): void {
    const { compilerIndex, stale } = useApp.getState();
    if (!compilerIndex || stale) return;
    set({ linked: link(compilerIndex, range) });
  }

  /** Generates the -O2 pipeline of the compiled program, pass by pass. */
  async optimize(): Promise<void> {
    const { builtSource, build, optimization, stale, busy, compiler } = useApp.getState();
    if (!builtSource || !build?.ok || stale || busy || compiler.phase !== "ready" || optimization.status === "running") return;
    const functions = isUnavailable(build.bundle.debugInfo) ? [] : build.bundle.debugInfo.functions.map((f) => f.name);
    set({ optimization: { status: "running" } });
    const r = await this.compiler.optimize<OptimizationPass[] | { available: false; reason: string }>(
      builtSource, functions, (reason) => ({ available: false, reason }));
    set({ optimization: Array.isArray(r) ? { status: "done", passes: r } : { status: "unavailable", reason: r.reason } });
    this.compilerStatus(Array.isArray(r)
      ? { message: `-O2 passes generated: ${r.length} changed the IR`, tone: "ok" }
      : { message: `Could not generate the -O2 passes: ${r.reason}`, tone: "bad" });
  }

  private makeEmulator(): EmulationClient {
    const emu = new EmulationClient(this.options.emulationWorker(), (error) => {
      if (this.emu !== emu) return;
      this.emu = null;
      this.loaded = false;
      this.token++;
      this.resume = null;
      set({ view: null, program: null, busy: false, running: false, waitingInput: false, error: error.message });
    });
    return emu;
  }

  private async load(bundle: ElfBundle): Promise<void> {
    const emu = this.emu ??= this.makeEmulator();
    set({ busy: true });
    try {
      await emu.request({ op: "load", elf: bundle.elf, debugInfo: bundle.debugInfo });
      this.loaded = true;
      const program = makeProgram(bundle);
      set({ program });
      // Like a debugger's "start": run to the first line of the user's code.
      if (program.lines) {
        const r = await this.seek(0, { kind: "lineChange" }, this.token);
        program.startStep = r.reason === "found" ? r.step : 0;
        await this.show(program.startStep);
        if (r.reason === "input") this.waitForInput(() => this.reset());
      } else {
        await this.show(0);
      }
    } catch (e) {
      set({ error: `Could not load the program into the emulator: ${(e as Error).message}` });
    } finally {
      set({ busy: false });
    }
  }

  private async show(step: number): Promise<View | null> {
    if (!this.emu || !this.loaded) return null;
    const emu = this.emu;
    const view = await emu.request<View>({ op: "view", step });
    if (emu !== this.emu) return null;
    // A new position ends the user's cross-highlighting selection: the panels follow the execution again.
    set({ view, selectedAddress: null, selectedLine: null, libraryPrompt: null });
    this.refresh(view);
    return view;
  }

  private timelineFrontier = -1;
  private diffTimer: ReturnType<typeof setTimeout> | undefined;

  /** Keeps the timeline markers and the comparison with the marked step up to date (never while running). */
  private refresh(view: View): void {
    const st = useApp.getState();
    if (st.running || !this.emu) return;
    if (view.frontier !== this.timelineFrontier) {
      this.timelineFrontier = view.frontier;
      const emu = this.emu;
      void emu.request<Timeline>({ op: "timeline", buckets: 480 }).then((timeline) => {
        if (emu === this.emu && this.loaded && timeline.frontier === this.timelineFrontier) set({ timeline });
      }).catch(() => undefined);
    }
    clearTimeout(this.diffTimer);
    if (st.mark === null) { if (st.diff) set({ diff: null }); return; }
    this.diffTimer = setTimeout(() => {
      const mark = useApp.getState().mark;
      if (mark === null || !this.emu) return;
      void this.emu.request<StateDiff>({ op: "diff", a: mark, b: view.step }).then((diff) => {
        if (useApp.getState().view === view) set({ diff });
      }).catch(() => undefined);
    }, 120);
  }

  /** Marks the current step so that it can be compared with any other (and used as a "back to" point). */
  setMark(step: number | null): void {
    set({ mark: step, diff: null });
    const view = useApp.getState().view;
    if (view) this.refresh(view);
  }

  /** The nearest breakpoint line entry or the mark before the current step; the start of the program if none. */
  backToPoint(): Promise<void> {
    return this.command(async (view) => {
      const { breakpoints, mark, program } = useApp.getState();
      let target = -1;
      if (breakpoints.length > 0 && program?.lines) {
        target = await this.emu!.request<number>({ op: "locate", from: view.step, direction: "backward", query: { kind: "lines", lines: breakpoints } });
      }
      if (mark !== null && mark < view.step) target = Math.max(target, mark);
      await this.show(target >= 0 ? target : 0);
    });
  }

  /** Jumps to the previous/next call, return, system call or error of the recording. */
  jumpToMarker(control: "call" | "return" | "syscall" | "trap", direction: 1 | -1): Promise<void> {
    return this.command(async (view) => {
      const query: StepQuery = control === "trap" ? { kind: "trap" } : { kind: "control", control };
      const k = direction > 0
        ? await this.emu!.request<number>({ op: "locate", from: view.step + 1, direction: "forward", query })
        : await this.emu!.request<number>({ op: "locate", from: view.step, direction: "backward", query });
      if (k >= 0) await this.show(direction > 0 ? Math.min(k + 1, useApp.getState().view?.frontier ?? k + 1) : k);
    });
  }

  /** Variable accesses: the nearest earlier/later instruction that reads or writes [addr, addr + size). */
  async accessAround(addr: number, size: number): Promise<{ before: number; after: number } | null> {
    const view = useApp.getState().view;
    if (!this.emu || !this.loaded || !view) return null;
    const query: StepQuery = { kind: "memAccess", addr, size };
    const [before, after] = await Promise.all([
      this.emu.request<number>({ op: "locate", from: view.step, direction: "backward", query }),
      view.step < view.frontier ? this.emu.request<number>({ op: "findNext", from: view.step, query }) : Promise.resolve(-1),
    ]);
    return { before, after };
  }

  /** Repeats `advance` requests until the query matches, the program stops, or the command is cancelled. */
  private async seek(from: number, query: StepQuery | null, token: number): Promise<AdvanceResult> {
    for (;;) {
      const r = await this.emu!.request<AdvanceResult>({ op: "advance", from, query, maxSteps: CHUNK });
      if (r.reason !== "budget" || token !== this.token) return r;
      // Show progress while a long run continues.
      if (useApp.getState().running) await this.show(r.step);
    }
  }

  private waitForInput(resume: () => Promise<void>): void {
    this.resume = resume;
    set({ waitingInput: true });
  }

  /** Runs one command at a time; commands issued while another is running are ignored. */
  private async command(fn: (view: View, token: number) => Promise<void>): Promise<void> {
    const st = useApp.getState();
    if (!this.emu || !this.loaded || !st.view || st.busy) return;
    set({ busy: true, error: null });
    this.inCommand = true;
    try {
      await fn(st.view, this.token);
    } catch (e) {
      set({ error: (e as Error).message });
    } finally {
      this.inCommand = false;
      set({ busy: false });
      // The student kept moving the timeline while a command ran: the last position wins.
      const pending = this.pendingSeek;
      if (pending !== null) { this.pendingSeek = null; void this.goTo(pending); }
    }
  }

  private pendingSeek: number | null = null;
  /** The student chose to go through library code instruction by instruction: it lasts until their own code is reached. */
  private walkLibrary = false;
  /** True while a command (a step, a run) is in flight, as opposed to the load that precedes the first one. */
  private inCommand = false;

  /** Moves forward to the next match of `query` from the current step (null: to the end of the program). */
  private async forward(view: View, query: StepQuery | null, token: number, again: () => Promise<void>): Promise<AdvanceResult> {
    const r = await this.seek(view.step + 1, query, token);
    await this.show(r.step);
    if (r.reason === "input") this.waitForInput(again);
    return r;
  }

  /**
   * The next instruction of the user's code. Library code (printf, malloc...) between two of them runs as one
   * step, so the student does not wade through hundreds of instructions of code they did not write. With
   * "include library" in the menu, or without debug information, it is exactly one instruction.
   */
  stepInstruction(): Promise<void> {
    return this.command(async (view, token) => {
      if (view.next === null && view.finished) return;
      const { includeLibrary, program } = useApp.getState();
      if (includeLibrary || this.walkLibrary || !program?.lines) {
        if (view.step + 1 <= view.frontier) { await this.show(view.step + 1); await this.endLibraryWalk(); return; }
        const r = await this.emu!.request<AdvanceResult>({ op: "advance", from: view.step + 1, query: null, maxSteps: 1 });
        if (r.reason === "input" && r.step === view.step) { this.waitForInput(() => this.stepInstruction()); return; }
        await this.show(Math.min(view.step + 1, r.step));
        await this.endLibraryWalk();
        return;
      }
      await this.forwardAsking(view, token);
    });
  }

  /**
   * Like `forward` to the next instruction of the student's code, but when that means skipping a long stretch of code
   * they did not write (printf, scanf, start-up...) it stops and asks first: watch it all, or jump to their next line.
   */
  private async forwardAsking(view: View, token: number, askOnly = false): Promise<void> {
    const r = await this.seek(view.step + 1, { kind: "userCode" }, token);
    if (token === this.token && r.step - view.step - 1 >= LIBRARY_PROMPT_MIN) {
      // Three situations: before the student's code has started, in the middle of it (a library call), and after it
      // has finished (only the library's clean-up is left).
      const last = await this.emu!.request<number>({ op: "locate", from: view.step + 1, direction: "backward", query: { kind: "userCode" } });
      const kind = last < 0 ? "before" : r.reason === "end" ? "after" : "library";
      set({ libraryPrompt: { from: view.step, to: r.step, reason: r.reason, kind }, autoplay: false });
      return;
    }
    if (askOnly) return; // nothing to ask: the next tick of the automatic mode moves on as usual
    await this.show(r.step);
    if (r.reason === "input") this.waitForInput(() => this.stepInstruction());
  }

  /**
   * The answer to the library card: jump past the library code to the student's next line, or run it all as usual,
   * one instruction at a time (the timeline can still jump over it afterwards).
   */
  answerLibrary(runAll: boolean): Promise<void> {
    const p = useApp.getState().libraryPrompt;
    if (!p) return Promise.resolve();
    set({ libraryPrompt: null });
    if (runAll) this.walkLibrary = true;
    return this.command(async (view) => {
      if (view.step !== p.from) { this.walkLibrary = false; return; } // the student moved on meanwhile
      if (runAll) { await this.show(p.from + 1); return; }
      await this.show(p.to);
      if (p.reason === "input") this.waitForInput(() => this.stepInstruction());
    });
  }

  /** Back to skipping library code once the walk through it reaches the student's own code again. */
  private async endLibraryWalk(): Promise<void> {
    if (!this.walkLibrary || !this.emu) return;
    const v = useApp.getState().view;
    if (!v) return;
    const k = await this.emu.request<number>({ op: "locate", from: v.step + 1, direction: "backward", query: { kind: "userCode" } });
    if (k === v.step) this.walkLibrary = false;
  }

  dismissLibrary(): void { set({ libraryPrompt: null }); }

  /** Next C line, entering called functions that have debug information ("step into"). */
  stepLine(): Promise<void> {
    return this.command(async (view, token) => { await this.forward(view, { kind: "lineChange" }, token, () => this.stepLine()); });
  }

  /** Next C line of this function or its callers: calls run to completion ("step over"). */
  stepOver(): Promise<void> {
    return this.command(async (view, token) => { await this.forward(view, { kind: "lineChange", maxDepth: view.depth }, token, () => this.stepOver()); });
  }

  backInstruction(): Promise<void> {
    return this.command(async (view) => {
      if (view.step <= 0) return;
      const { includeLibrary, program } = useApp.getState();
      if (includeLibrary || this.walkLibrary || !program?.lines) { await this.show(view.step - 1); return; }
      const k = await this.emu!.request<number>({ op: "locate", from: view.step, direction: "backward", query: { kind: "userCode" } });
      await this.show(k >= 0 ? k : 0);
    });
  }

  /** "Forward" / "Back": one instruction or one line of C, as the granularity of the current view says. */
  async forwardStep(fromAuto = false): Promise<void> {
    if (!fromAuto) set({ autoplay: false }); // stepping by hand takes over from the automatic mode
    if (fromAuto && await this.resumeAtUserCode()) {
      // Landed on the last instruction of the student's code: if the next step runs library code, ask right away
      // instead of making them wait a whole stage for the question.
      await this.command(async (v, token) => { await this.forwardAsking(v, token, true); });
      return;
    }
    const { granularity, workspace, program } = useApp.getState();
    const by = granularity[workspace === "world" ? "world" : "debugger"];
    if (by !== "line" && this.walkTo(+1)) return Promise.resolve();
    if (by === "line" && program?.lines) return this.stepLine();
    return this.stepInstructionNarrated();
  }

  /**
   * When the timeline was left inside library code (printf, start-up), the automatic mode resumes from the start of
   * the last instruction of the student's code before that point, so it carries on from a place that can be followed
   * instead of jumping to wherever the library call ends. True when it moved there (that is the step for this tick).
   */
  private async resumeAtUserCode(): Promise<boolean> {
    const { includeLibrary, program, view } = useApp.getState();
    if (includeLibrary || this.walkLibrary || !program?.lines || !view || !this.emu) return false;
    let moved = false;
    await this.command(async (v) => {
      const k = await this.emu!.request<number>({ op: "locate", from: v.step + 1, direction: "backward", query: { kind: "userCode" } });
      if (k >= 0 && k < v.step) { await this.show(k); moved = true; }
    });
    return moved;
  }

  /**
   * One instruction of the student's code. When the step had to skip library code (printf, start-up) the view lands
   * just before the next instruction of the student's code; in the narrated machine that instruction is then run too,
   * so a press of Next always shows something happening instead of a silent jump.
   */
  private async stepInstructionNarrated(): Promise<void> {
    const before = useApp.getState().view?.step;
    await this.stepInstruction();
    const st = useApp.getState();
    const v = st.view;
    if (before !== undefined && v && st.workspace === "world" && st.narrate && v.step > before + 1 && !(v.finished && v.step >= v.frontier)) await this.stepInstruction();
  }

  backStep(): Promise<void> {
    set({ autoplay: false });
    const { granularity, workspace, program } = useApp.getState();
    const by = granularity[workspace === "world" ? "world" : "debugger"];
    if (by !== "line" && this.walkTo(-1)) return Promise.resolve();
    return by === "line" && program?.lines ? this.backLine() : this.backInstruction();
  }

  /** Moves through the stages of the instruction on screen (narrated walk); false when there is none to move through. */
  private walkTo(delta: 1 | -1): boolean {
    const st = useApp.getState();
    const w = st.walk;
    if (st.workspace !== "world" || !st.narrate || st.busy || st.running || !w || !st.view?.previous || w.step !== st.view.step) return false;
    const n = walkLength(datapathEvents(st.view.previous), st.mode);
    const index = w.index + delta;
    if (index < 0 || index >= n) return false;
    set({ walk: { step: w.step, index } });
    return true;
  }

  backLine(): Promise<void> {
    return this.command(async (view) => {
      const k = await this.emu!.request<number>({ op: "locate", from: view.step, direction: "backward", query: { kind: "lineChange" } });
      await this.show(k >= 0 ? k : 0);
    });
  }

  /** Back to the first line of the program. The recording is kept, so going forward again is instant. */
  reset(): Promise<void> {
    set({ autoplay: false });
    return this.command(async () => { await this.show(useApp.getState().program?.startStep ?? 0); });
  }

  /**
   * Jumps to a recorded step (the timeline, markers, links). Dragging the timeline fires many of these: when a command
   * is still running the last one is remembered and applied right after, so the screen always ends on the slider.
   */
  goTo(step: number): Promise<void> {
    const st = useApp.getState();
    // Choosing a position by hand takes over from the automatic mode, like any other manual step: the view stays
    // exactly where the student put it instead of carrying on (which from library code could run to the end).
    set({ lastSeekAt: Date.now(), autoplay: false });
    if (st.running) this.pause();
    if (st.busy) {
      // A step or run still in flight is cancelled at its next chunk, so the slider never waits for it to finish.
      if (this.inCommand) this.token++;
      this.pendingSeek = step;
      return Promise.resolve();
    }
    return this.command(async (view) => { await this.show(Math.max(0, Math.min(step, view.frontier))); });
  }

  /**
   * Continues until a breakpoint, the end of the program, or a pause. At "Maximum" speed it runs in chunks;
   * otherwise it animates the first lines one by one (instruction by instruction without debug information)
   * and then carries on in chunks.
   */
  run(): Promise<void> {
    const token = ++this.token;
    set({ running: true, autoplay: false });
    return this.command(async (view) => {
      const { speed, breakpoints, program } = useApp.getState();
      const delay = SPEEDS[speed]?.delayMs ?? 0;
      const bps: StepQuery | null = breakpoints.length > 0 && program?.lines ? { kind: "lines", lines: breakpoints } : null;
      if (delay === 0) { await this.forward(view, bps, token, () => this.run()); return; }
      let animated = 0;
      for (let v = view; token === this.token && !(v.finished && v.step >= v.frontier);) {
        // Watching line by line is for the first lines only: a long program (a recursion, a big loop) would take
        // hours at this pace, so after a while the run carries on at full speed until a breakpoint or the end.
        if (++animated > ANIMATED_RUN_LINES) { await this.forward(v, bps, token, () => this.run()); return; }
        const r = program?.lines
          ? await this.forward(v, { kind: "lineChange" }, token, () => this.run())
          : await this.stepOnce(v);
        const now = useApp.getState().view!;
        if (r.reason !== "found" || now.step === v.step) break;
        if (now.line !== null && breakpoints.includes(now.line)) break;
        v = now;
        await this.sleep(delay);
      }
    }).finally(() => {
      if (token === this.token) set({ running: false });
      const v = useApp.getState().view;
      if (v) this.refresh(v);
    });
  }

  /** One instruction forward (animation without debug information). */
  private async stepOnce(view: View): Promise<AdvanceResult> {
    const r = await this.emu!.request<AdvanceResult>({ op: "advance", from: view.step + 1, query: null, maxSteps: 1 });
    const step = Math.min(view.step + 1, Math.max(r.step, view.step));
    await this.show(step);
    if (r.reason === "input" && step === view.step) this.waitForInput(() => this.run());
    return { step, reason: step > view.step ? "found" : r.reason };
  }

  pause(): void {
    this.token++;
    set({ running: false });
    const v = useApp.getState().view;
    if (v) this.refresh(v);
  }

  toggleBreakpoint(line: number): void {
    const bps = useApp.getState().breakpoints;
    set({ breakpoints: bps.includes(line) ? bps.filter((l) => l !== line) : [...bps, line].sort((a, b) => a - b) });
  }

  /** Sends a line of text (plus a newline) to the program's stdin and resumes what was waiting for it. */
  async sendInput(text: string): Promise<void> {
    if (!this.emu || !this.loaded) return;
    try { await this.emu.request({ op: "feedInput", bytes: new TextEncoder().encode(text + "\n") }); }
    catch (e) { set({ error: (e as Error).message }); return; }
    set({ waitingInput: false, inputEcho: useApp.getState().inputEcho + text + "\n" });
    await this.continueAfterInput();
  }

  /** End of input (EOF): further reads return 0 bytes. */
  async closeInput(): Promise<void> {
    if (!this.emu || !this.loaded) return;
    try { await this.emu.request({ op: "closeInput" }); }
    catch (e) { set({ error: (e as Error).message }); return; }
    set({ waitingInput: false });
    await this.continueAfterInput();
  }

  private async continueAfterInput(): Promise<void> {
    const resume = this.resume;
    this.resume = null;
    if (resume) await resume();
  }

  /** Recorded instructions [from, to) of the current program (at most `limit`), or null without a program. */
  records(from: number, to: number, limit = 5000): Promise<RecordWithNotes[]> | null {
    if (!this.emu || !this.loaded || to <= from) return null;
    return this.emu.request<RecordWithNotes[]>({ op: "getRecords", from, to: Math.min(to, from + limit) });
  }

  /**
   * What is left of a finished run: the exit code, the variables of the student's functions at the last line they
   * were alive (the stack frames are gone once the program ends), what was printed and what the heap still holds.
   */
  async finalSummary(): Promise<FinalSummary | null> {
    const view = useApp.getState().view;
    if (!view || !this.emu) return null;
    let at = view.step;
    let entries: StackEntry[] = [];
    for (let attempt = 0; attempt < 4; attempt++) {
      const k = await this.emu.request<number>({ op: "locate", from: at, direction: "backward", query: { kind: "lineChange" } });
      if (k < 0) break;
      entries = await this.emu.request<StackEntry[]>({ op: "stack", step: k });
      at = k;
      if (entries.some((e) => e.view?.variables.some((v) => v.value.kind !== "unavailable"))) break;
    }
    const functions = entries.filter((e) => e.view !== null).slice(-2).map((e) => ({
      name: e.frame.function,
      vars: e.view!.variables.filter((v) => v.value.kind !== "unavailable").slice(0, 8).map((v) => ({
        name: v.name, type: v.typeName,
        text: v.value.kind === "scalar" ? v.value.text : v.value.kind === "aggregate" ? `{ ${v.value.elements.length} items }` : "",
      })),
    })).filter((f) => f.vars.length > 0);
    return {
      exitCode: view.state.exitCode, trap: view.trap?.explanation ?? null, stdout: view.output.stdout, stderr: view.output.stderr,
      functions, heapLive: view.heap.live.length, heapEver: view.heap.live.length + view.heap.freed.length, steps: view.step,
    };
  }

  /** The last step before the current one that wrote `reg`, with its record, or null if none did. */
  async lastWrite(reg: number): Promise<RecordWithNotes | null> {
    const view = useApp.getState().view;
    if (!this.emu || !this.loaded || !view) return null;
    const k = await this.emu.request<number>({ op: "locate", from: view.step, direction: "backward", query: { kind: "regWrite", reg } });
    return k < 0 ? null : (await this.records(k, k + 1))?.[0] ?? null;
  }

  readMemory(addr: number, length: number): Promise<Uint8Array> | null {
    const view = useApp.getState().view;
    if (!this.emu || !this.loaded || !view) return null;
    return this.emu.request<Uint8Array>({ op: "readMemory", step: view.step, addr, length });
  }
}
