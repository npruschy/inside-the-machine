import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToolchainClient, compileFailure, type ClientStatus, type WorkerLike, type WorkerReply, type WorkerRequest } from "../src/client";
import type { CompileResult } from "../src/compile";
import { DEFAULT_LIMITS, sourceTooLarge, truncateArtifact } from "../src/limits";

class FakeWorker implements WorkerLike {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((ev: { message?: string }) => void) | null = null;
  terminated = false;
  requests: WorkerRequest[] = [];
  /** When set, the worker answers automatically. */
  auto: { ready: boolean; compile: boolean } = { ready: true, compile: true };
  postMessage(m: unknown): void {
    const req = m as WorkerRequest;
    this.requests.push(req);
    if (req.type === "init" && this.auto.ready) queueMicrotask(() => this.reply({ type: "ready", loadMs: 1 }));
    if (req.type === "compile" && this.auto.compile) queueMicrotask(() => this.reply({ type: "result", id: req.id, result: okResult(req.source) }));
  }
  terminate(): void { this.terminated = true; }
  reply(m: WorkerReply): void { this.onmessage?.({ data: m }); }
}

const okResult = (source: string): CompileResult => ({ ok: true, stage: "done", diagnostics: [], rawLog: source, explanations: [], timingsMs: { compile: 1, link: 1, verify: 1, objdump: 1 }, peakMemoryBytes: 0 });

describe("ToolchainClient", () => {
  let workers: FakeWorker[];
  let statuses: ClientStatus[];
  const make = (limits = { ...DEFAULT_LIMITS, compileTimeoutMs: 1000 }, configure?: (w: FakeWorker) => void) =>
    new ToolchainClient(() => { const w = new FakeWorker(); configure?.(w); workers.push(w); return w; }, { limits, failure: compileFailure, events: { onStatus: (s) => statuses.push(s) } });

  beforeEach(() => { workers = []; statuses = []; vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  it("loads, compiles and returns the worker's result", async () => {
    const c = make();
    await c.start();
    const r = await c.compile("int main(){}");
    expect(r.ok).toBe(true);
    expect(r.rawLog).toBe("int main(){}");
    expect(statuses).toEqual(["loading", "ready", "compiling", "ready"]);
    c.dispose();
  });

  it("terminates the worker and reports a clear message when the time limit is exceeded", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    const p = c.compile("#define A x x\n");
    await vi.advanceTimersByTimeAsync(1000);
    const r = await p;
    expect(r.ok).toBe(false);
    expect(r.explanations[0]).toMatch(/exceeded the maximum time of 1 s/);
    expect(r.explanations[0]).toMatch(/macro/);
    expect(workers[0]!.terminated).toBe(true);
    expect(workers.length).toBe(2); // a fresh worker replaced it
    expect(statuses).toContain("restarting");
  });

  it("after a timeout the client works again with the new worker", async () => {
    const c = make(undefined, (w) => { if (workers.length === 0) w.auto.compile = false; });
    await c.start();
    const p = c.compile("a");
    await vi.advanceTimersByTimeAsync(1000);
    await p;
    await vi.advanceTimersByTimeAsync(0);
    const r = await c.compile("b");
    expect(r.ok).toBe(true);
    expect(r.rawLog).toBe("b");
    c.dispose();
  });

  it("cancel() resolves the pending compilation and restarts the compiler", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    const p = c.compile("x");
    c.cancel();
    const r = await p;
    expect(r.explanations).toEqual(["Compilation cancelled."]);
    expect(workers[0]!.terminated).toBe(true);
    expect(workers.length).toBe(2);
  });

  it("ignores replies from a worker that was already replaced", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    const p = c.compile("x");
    const stale = workers[0]!;
    c.cancel();
    await p;
    stale.reply({ type: "result", id: 1, result: okResult("stale") });
    const second = workers[1]!;
    await vi.advanceTimersByTimeAsync(0);
    second.auto.compile = true;
    const r = await c.compile("fresh");
    expect(r.rawLog).toBe("fresh");
  });

  it("a worker error during compilation becomes a failed result and a restart", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    const p = c.compile("x");
    workers[0]!.onerror?.({ message: "boom" });
    const r = await p;
    expect(r.explanations[0]).toMatch(/boom/);
    expect(workers.length).toBe(2);
  });

  it("an error message from the worker fails the pending compilation", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    const p = c.compile("x");
    workers[0]!.reply({ type: "error", message: "assets could not be loaded" });
    expect((await p).explanations[0]).toMatch(/assets could not be loaded/);
  });

  it("cancel() called in the same tick as compile() still cancels (registered synchronously)", async () => {
    const c = make();
    await c.start();
    const p = c.compile("x");
    c.cancel(); // no await in between
    expect((await p).explanations).toEqual(["Compilation cancelled."]);
    await vi.advanceTimersByTimeAsync(0);
    expect(workers[0]!.requests.filter((r) => r.type === "compile")).toEqual([]);
  });

  it("the time budget does not include the time spent loading the compiler", async () => {
    const c = make({ ...DEFAULT_LIMITS, compileTimeoutMs: 1000 }, (w) => { w.auto.ready = false; });
    const started = c.start();
    const p = c.compile("x");
    await vi.advanceTimersByTimeAsync(5000); // loading takes longer than the compile limit
    workers[0]!.auto.compile = true;
    workers[0]!.reply({ type: "ready", loadMs: 5000 });
    await started;
    expect((await p).ok).toBe(true);
  });

  it("rejects a second compilation while one is running", async () => {
    const c = make(undefined, (w) => { w.auto.compile = false; });
    await c.start();
    void c.compile("one");
    await expect(c.compile("two")).rejects.toThrow(/already running/);
    c.dispose();
  });

  it("rejects initialization and queued requests, then permits a retry", async () => {
    const c = make(undefined, (w) => { if (!workers.length) w.auto.ready = false; });
    const started = c.start();
    const pending = c.compile("queued");
    workers[0]!.reply({ type: "error", message: "Invalid compiler manifest" });
    await expect(started).rejects.toThrow(/manifest/);
    expect((await pending).explanations).toEqual(["Invalid compiler manifest"]);
    expect(statuses.at(-1)).toBe("error");
    expect(workers[0]!.terminated).toBe(true);
    await c.start();
    expect((await c.compile("ready")).ok).toBe(true);
    c.dispose();
  });

  it("gives up when a compiler never sends ready", async () => {
    const worker = new FakeWorker();
    worker.auto.ready = false;
    const c = new ToolchainClient(() => worker, { initTimeoutMs: 1000, failure: compileFailure });
    const started = expect(c.start()).rejects.toThrow(/too long/);
    await vi.advanceTimersByTimeAsync(1000);
    await started;
    expect(worker.terminated).toBe(true);
  });

  it("forwards download progress", async () => {
    const seen: number[] = [];
    const c = new ToolchainClient(() => { const w = new FakeWorker(); w.auto.ready = false; workers.push(w); return w; }, { failure: compileFailure, events: { onProgress: (e) => seen.push(e.loaded) } });
    const started = c.start();
    workers[0]!.reply({ type: "progress", asset: "llvm.wasm", loaded: 5, total: 10, fromCache: false });
    workers[0]!.reply({ type: "ready", loadMs: 3 });
    await started;
    expect(seen).toEqual([5]);
  });
});

describe("limits", () => {
  it("rejects sources above the size limit with the numbers involved", () => {
    const limits = { ...DEFAULT_LIMITS, maxSourceBytes: 1024 };
    expect(sourceTooLarge("x".repeat(1024), limits)).toBeNull();
    expect(sourceTooLarge("x".repeat(2048), limits)).toMatch(/2 KiB.*1 KiB/);
  });
  it("counts bytes, not characters", () => {
    expect(sourceTooLarge("é".repeat(600), { ...DEFAULT_LIMITS, maxSourceBytes: 1000 })).not.toBeNull();
  });
  it("truncates oversized artifacts with a visible notice and leaves small ones alone", () => {
    const limits = { ...DEFAULT_LIMITS, maxArtifactChars: 100 };
    expect(truncateArtifact("short", limits)).toEqual({ text: "short", truncated: false });
    const big = truncateArtifact("a".repeat(500), limits);
    expect(big.truncated).toBe(true);
    expect(big.text.startsWith("a".repeat(100))).toBe(true);
    expect(big.text).toMatch(/truncated.*500/);
  });
});
