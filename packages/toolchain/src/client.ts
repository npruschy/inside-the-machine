import type { CompileOptions, CompileResult } from "./compile";
import { DEFAULT_LIMITS, type Limits } from "./limits";

/** Minimal surface of a Web Worker, so the client can be tested with a fake. */
export interface WorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((ev: { data: unknown }) => void) | null;
  onmessageerror?: (() => void) | null;
  onerror: ((ev: { message?: string }) => void) | null;
}

/** `assetBase`: absolute URL of the directory holding manifest.json, llvm.wasm and sysroot.bin. */
export type WorkerRequest =
  | { type: "init"; assetBase?: string }
  | { type: "compile"; id: number; source: string; options?: CompileOptions }
  /** The -O2 pipeline pass by pass for these functions (expensive, so only on request). */
  | { type: "optimize"; id: number; source: string; functions: string[] };
export type WorkerReply =
  | { type: "progress"; asset: string; loaded: number; total: number; fromCache: boolean }
  | { type: "ready"; loadMs: number }
  | { type: "result"; id: number; result: unknown }
  | { type: "error"; id?: number; message: string };

export type ClientStatus = "loading" | "ready" | "compiling" | "restarting" | "error";

export interface ClientEvents {
  onProgress?: (e: Extract<WorkerReply, { type: "progress" }>) => void;
  onStatus?: (status: ClientStatus, detail?: string) => void;
  /** The compiler finished loading; `loadMs` is the download + integrity check + Wasm compilation time. */
  onReady?: (loadMs: number) => void;
}

/** The failed result the client produces itself when it has to interrupt a compilation. */
export const compileFailure = (explanation: string, rawLog = ""): CompileResult => ({
  ok: false, stage: "compile", diagnostics: [], rawLog, explanations: [explanation],
  timingsMs: { compile: 0, link: 0, verify: 0, objdump: 0 }, peakMemoryBytes: 0,
});

export interface ClientOptions<R> {
  limits?: Limits;
  /** Builds the result the client returns when it cancels or times out a compilation. */
  failure: (explanation: string) => R;
  events?: ClientEvents;
  /** Passed to the worker on start (see WorkerRequest). */
  assetBase?: string;
  initTimeoutMs?: number;
}

/**
 * Runs compilations inside a Worker with a watchdog. If a compilation exceeds the time limit (a macro
 * explosion, a pathological program) or the user cancels, the Worker is terminated, which frees all of its
 * memory, and a fresh one is started. The page's own thread is never blocked.
 */
export class ToolchainClient<R = CompileResult> {
  private worker: WorkerLike | null = null;
  private ready: Promise<void> | null = null;
  private initialization: { resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;
  private nextId = 1;
  private pending: { id: number; resolve: (r: unknown) => void; fail: (explanation: string) => unknown; timer: ReturnType<typeof setTimeout> | undefined } | null = null;

  readonly limits: Limits;
  private readonly failure: (explanation: string) => R;
  private readonly events: ClientEvents;
  private readonly assetBase: string | undefined;
  private readonly initTimeoutMs: number;

  constructor(private readonly spawn: () => WorkerLike, options: ClientOptions<R>) {
    this.limits = options.limits ?? DEFAULT_LIMITS;
    this.failure = options.failure;
    this.events = options.events ?? {};
    this.assetBase = options.assetBase;
    this.initTimeoutMs = options.initTimeoutMs ?? 120_000;
  }

  /** Starts (or restarts) the worker and resolves when the compiler is loaded. */
  start(): Promise<void> {
    this.dispose();
    this.events.onStatus?.("loading");
    const ready = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.fail("The compiler took too long to load. Retry to load it again."), this.initTimeoutMs);
      this.initialization = { resolve, reject, timer };
    });
    this.ready = ready;
    // The caller can also await the failure; fire-and-forget starts must not reject globally.
    void ready.catch(() => undefined);
    try {
      const worker = this.spawn();
      this.worker = worker;
      worker.onmessage = (ev) => this.handle(worker, ev.data as WorkerReply);
      worker.onerror = (ev) => this.worker === worker && this.fail(`Internal compiler error: ${ev.message ?? "unknown"}`);
      worker.onmessageerror = () => this.worker === worker && this.fail("Could not read a reply from the compiler.");
      worker.postMessage({ type: "init", assetBase: this.assetBase } satisfies WorkerRequest);
    } catch (e) {
      this.fail(e instanceof Error ? e.message : String(e));
    }
    return ready;
  }

  /**
   * The pending compilation is registered synchronously, so `cancel()` called in the same tick still takes
   * effect. The time budget starts when the request is actually sent to the compiler, not while it loads.
   */
  compile(source: string, options?: CompileOptions): Promise<R> {
    return this.submit<R>((id) => ({ type: "compile", id, source, options }), this.failure);
  }

  /** The -O2 optimisation passes of `functions`, under the same watchdog and cancellation as a compilation. */
  optimize<T>(source: string, functions: string[], failure: (explanation: string) => T): Promise<T> {
    return this.submit<T>((id) => ({ type: "optimize", id, source, functions }), failure);
  }

  private submit<T>(request: (id: number) => WorkerRequest, failure: (explanation: string) => T): Promise<T> {
    if (this.pending) return Promise.reject(new Error("a compilation is already running"));
    if (!this.ready) return Promise.resolve(failure("The compiler is not loaded. Retry first."));
    const ready = this.ready;
    const id = this.nextId++;
    return new Promise<T>((resolve) => {
      const entry = { id, resolve: resolve as (r: unknown) => void, fail: failure, timer: undefined as ReturnType<typeof setTimeout> | undefined };
      this.pending = entry;
      void ready.then(() => {
        const worker = this.worker;
        if (this.pending !== entry || !worker) return; // cancelled or replaced while loading
        entry.timer = setTimeout(() => this.abort(
          `Compilation exceeded the maximum time of ${(this.limits.compileTimeoutMs / 1000).toFixed(0)} s and was interrupted. ` +
          `It may be caused by runaway macro expansion or a program that is too complex; your browser has not frozen.`), this.limits.compileTimeoutMs);
        this.events.onStatus?.("compiling");
        try { worker.postMessage(request(id)); }
        catch (e) { this.abort(e instanceof Error ? e.message : String(e)); }
      }, () => undefined);
    });
  }

  /** Cancels the running compilation (if any) and restarts the compiler. */
  cancel(): void {
    this.abort("Compilation cancelled.");
  }

  dispose(): void { this.close("The compiler was stopped."); }

  private settlePending(explanation: string): void {
    const p = this.pending;
    this.pending = null;
    if (p) { clearTimeout(p.timer); p.resolve(p.fail(explanation)); }
  }

  private close(explanation: string): void {
    this.settlePending(explanation);
    const starting = this.initialization;
    this.initialization = null;
    if (starting) { clearTimeout(starting.timer); starting.reject(new Error(explanation)); }
    this.ready = null;
    const worker = this.worker;
    this.worker = null;
    worker?.terminate();
  }

  private abort(explanation: string): void {
    this.settlePending(explanation);
    this.events.onStatus?.("restarting", explanation);
    void this.start();
  }

  private fail(message: string): void {
    if (!this.initialization && this.pending) { this.abort(message); return; }
    this.close(message);
    this.events.onStatus?.("error", message);
  }

  private handle(from: WorkerLike, m: WorkerReply): void {
    if (from !== this.worker) return; // a message from a worker that was already replaced
    if (m.type === "progress") this.events.onProgress?.(m);
    else if (m.type === "ready" && this.initialization) {
      const starting = this.initialization;
      this.initialization = null;
      clearTimeout(starting.timer);
      this.events.onStatus?.("ready");
      this.events.onReady?.(m.loadMs);
      starting.resolve();
    }
    else if (m.type === "result" && this.pending?.id === m.id) {
      if (this.pending.timer) clearTimeout(this.pending.timer);
      const { resolve } = this.pending;
      this.pending = null;
      this.events.onStatus?.("ready");
      resolve(m.result);
    } else if (m.type === "error" && (m.id === undefined || this.pending?.id === m.id)) this.fail(m.message);
  }
}
