// The UI state. Panels read it; only the controller (and a few pure UI setters) write it.
import type { CompilerIndex, Linked, NumberFormat, SourceRange } from "@itm/viz";
import type { DisassembledInstr, ElfBundle, OptimizationPass } from "@itm/trace";
import { create } from "zustand";
import type { BuildOutcome } from "../bundle";
import type { StateDiff, Timeline, View } from "../emulation-service";
import type { LineMap } from "../line-map";

export type Mode = "beginner" | "intermediate" | "advanced";
export type Workspace = "story" | "debugger" | "world" | "compiler" | "tour";
export type CameraPreset = "general" | "cpu" | "registers" | "ram" | "stack" | "heap" | "free";
export type Selection3D =
  | { type: "unit"; unit: string }
  | { type: "register"; reg: number }
  | { type: "page"; page: number }
  | { type: "frame"; index: number }
  | { type: "heap"; id: number }
  /** A variable of a stack frame: the 3D world shows where it lives and its accesses. */
  | { type: "variable"; frame: number; name: string; address: number; size: number }
  /** An address that no access may touch (null page, guard zone). */
  | { type: "forbidden"; name: string };
export type Stage = "tokens" | "ast" | "ir" | "opt" | "asm" | "machine" | "load";

export type OptimizationState =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; passes: OptimizationPass[] }
  | { status: "unavailable"; reason: string };

export interface CodeRange { name: string; start: number; end: number }

/** What the UI knows about the loaded program, computed once from its ElfBundle. */
export interface Program {
  bundle: ElfBundle;
  lines: LineMap | null;
  disassembly: DisassembledInstr[];
  /** Index into `disassembly` by address. */
  byAddress: Map<number, number>;
  /** Code ranges of every function symbol, ascending. */
  functions: CodeRange[];
  /** Addresses of each line of the user's code. */
  lineAddresses: Map<number, number[]>;
  /** First step on a line of the user's code (where "Compile and explore" stops). */
  startStep: number;
}

export interface CompilerStatus {
  phase: "loading" | "ready" | "compiling" | "restarting" | "error";
  progress: { loaded: number; total: number; asset: string; fromCache: boolean } | null;
  message: string;
  tone: "" | "ok" | "bad";
  loadMs: number | null;
}

export interface AppState {
  mode: Mode;
  source: string;
  /** The source changed after the last successful compilation. */
  stale: boolean;
  compiler: CompilerStatus;
  build: BuildOutcome | null;
  program: Program | null;
  view: View | null;
  /** A command is running in the emulation worker (stepping, seeking, loading). */
  busy: boolean;
  /** A continuous run is in progress (it can be paused). */
  running: boolean;
  waitingInput: boolean;
  /** Text typed by the user and sent to the program's stdin, in order. */
  inputEcho: string;
  speed: number;
  breakpoints: number[];
  /** Cross-highlighting: the C line and the instruction address the user selected. */
  selectedLine: number | null;
  selectedAddress: number | null;
  format: NumberFormat;
  memoryAddress: number | null;
  error: string | null;
  workspace: Workspace;
  /** Current chapter of the story (0 = source ... last = run on the CPU). */
  chapter: number;
  stage: Stage;
  /** Source text of the last successful build: compiler ranges refer to it. */
  builtSource: string | null;
  compilerIndex: CompilerIndex | null;
  /** The source selection being explored (UTF-8 byte offsets) and what it links to in every stage. */
  linked: Linked | null;
  optimization: OptimizationState;
  camera: CameraPreset;
  /** Director mode: the camera follows the area of the active event (only when it changes). */
  follow: boolean;
  quality: "high" | "low";
  selection3d: Selection3D | null;
  /** Timeline markers of the recording so far. */
  timeline: Timeline | null;
  /** A step the student marked to compare with the current one. */
  mark: number | null;
  /** Differences between the marked step and the current one (null without a mark). */
  diff: StateDiff | null;
  /** The code panel next to the 3D world / 2D panels. */
  codeHidden: boolean;
  codeWidth: number;
  /** What "Back" and "Forward" do in each view: one instruction or one line of C. */
  granularity: Record<"world" | "debugger", "instr" | "line">;
  /** Stepping also goes through library code (printf, malloc...); by default it only visits the user's code. */
  includeLibrary: boolean;
  /** The floating detail card of the 3D world is open. */
  detailOpen: boolean;
  /** Ask the browser to warn before the page is closed or reloaded with work in progress (nothing is kept). */
  warnOnLeave: boolean;
  /** The left panel of the machine view shows the C code or the assembly (one at a time, filling the panel). */
  codeTab: "c" | "asm";
  /** The stages play by themselves (the Auto button of the stages panel). */
  autoplay: boolean;
  /** When the student last moved on the timeline (the automatic mode waits a moment after it). */
  lastSeekAt: number;
  /** The next step would run code that is not the student's: the card asks whether to watch it or skip it. */
  libraryPrompt: { from: number; to: number; reason: string; kind: "before" | "library" | "after" } | null;
  /** Narrated walk: forward moves through the stages of an instruction before running the next one. */
  narrate: boolean;
  /** The stage being shown of the last executed instruction (null: no walk in progress). */
  walk: { step: number; index: number } | null;
  /** Where the components tour was opened from (it returns there when it ends). */
  tourFrom: Workspace | null;
  /** The legal dialog (privacy, terms, licenses, copyright) and the page it shows, or null when closed. */
  legal: "privacy" | "terms" | "licenses" | "copyright" | null;
  /** The summary card of a finished program is open. */
  finishCard: boolean;
  /** The "meet the parts" tour of the CPU: the index of the part being shown, or null. */
  parts: number | null;
  /** The datapath unit the camera leans towards during a walk. */
  focusUnit: string | null;
  /** The ends of the wire the data of the current stage travels along (the camera frames both). */
  focusFrom: string | null;
  focusTo: string | null;
  /** A memory page the walk is looking at (a load or store stage), or null. */
  focusTile: { x: number; z: number } | null;
  /** The datapath unit under the pointer. */
  hoverUnit: string | null;
  /** First-visit welcome and the guided tour. */
  intro: boolean;
  tour: number | null;
}

export const useApp = create<AppState>(() => ({
  mode: "intermediate",
  source: "",
  stale: false,
  compiler: { phase: "loading", progress: null, message: "Loading the compiler…", tone: "", loadMs: null },
  build: null,
  program: null,
  view: null,
  busy: false,
  running: false,
  waitingInput: false,
  inputEcho: "",
  speed: 1,
  breakpoints: [],
  selectedLine: null,
  selectedAddress: null,
  format: "hex",
  memoryAddress: null,
  error: null,
  workspace: "story",
  chapter: 0,
  stage: "tokens",
  builtSource: null,
  compilerIndex: null,
  linked: null,
  optimization: { status: "idle" },
  camera: "general",
  follow: false,
  quality: typeof navigator !== "undefined" && (navigator.hardwareConcurrency ?? 8) <= 4 ? "low" : "high",
  selection3d: null,
  timeline: null,
  mark: null,
  diff: null,
  codeHidden: false,
  codeWidth: 320,
  granularity: { world: "instr", debugger: "line" },
  includeLibrary: false,
  detailOpen: false,
  narrate: true,
  codeTab: "c",
  autoplay: false,
  lastSeekAt: 0,
  libraryPrompt: null,
  warnOnLeave: true,
  walk: null,
  parts: null,
  finishCard: false,
  legal: null,
  tourFrom: null,
  focusUnit: null,
  focusFrom: null,
  focusTo: null,
  focusTile: null,
  hoverUnit: null,
  intro: false,
  tour: null,
}));

export type { SourceRange };

export const set = (patch: Partial<AppState>) => useApp.setState(patch);

/** Which panels each mode shows: modes only filter panels and detail, they never change behaviour. */
export const PANELS: Record<Mode, ReadonlySet<string>> = {
  beginner: new Set(["console", "stack", "heap"]),
  intermediate: new Set(["console", "stack", "heap", "assembly", "registers"]),
  advanced: new Set(["console", "stack", "heap", "assembly", "registers", "machine", "datapath", "memory", "compiler"]),
};
