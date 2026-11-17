import type { WorkerLike } from "@itm/toolchain";
import type { EmuRequest } from "./emulation-service";

export type EmuReply = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

/** Promise-based access to the emulation worker with a watchdog for lost replies. */
export class EmulationClient {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, {
    resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout>;
  }>();

  constructor(private readonly worker: WorkerLike, private readonly onFailure?: (error: Error) => void, private readonly timeoutMs = 30_000) {
    worker.onmessage = (ev) => {
      const r = ev.data as EmuReply;
      const p = this.pending.get(r.id);
      if (!p) return;
      this.pending.delete(r.id);
      clearTimeout(p.timer);
      if (r.ok) p.resolve(r.value); else p.reject(new Error(r.error));
    };
    worker.onerror = (ev) => this.fail(ev.message ?? "The emulation worker failed.");
    worker.onmessageerror = () => this.fail("Could not read a reply from the emulator.");
  }

  request<T>(req: EmuRequest): Promise<T> {
    if (this.closed) return Promise.reject(new Error("The emulator is stopped; compile to start again."));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.fail("The emulator did not respond. Compile again to start a new run."), this.timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      try { this.worker.postMessage({ id, req }); }
      catch (e) { this.fail(e instanceof Error ? e.message : String(e)); }
    });
  }

  private fail(message: string, unexpected = true): void {
    if (this.closed) return;
    this.closed = true;
    this.worker.terminate();
    const error = new Error(message);
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(error); }
    this.pending.clear();
    if (unexpected) this.onFailure?.(error);
  }

  terminate(): void { this.fail("Emulation stopped.", false); }
}
