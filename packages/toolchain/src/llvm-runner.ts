// Runs one invocation of the single-binary LLVM driver (clang, ld.lld, objdump, ...) under WASI,
// on an in-memory file system. No host file system or network access is possible from here.
import { ConsoleStdout, Directory, File, OpenFile, PreopenDirectory, WASI } from "@bjorn3/browser_wasi_shim";

export type Tree = Map<string, File | Directory>;

/** These limits apply while LLVM writes, before bytes are accumulated in the host or cloned to the UI. */
const LOG_LIMIT = 4 << 20;
const HOST_WRITE_LIMIT = 32 << 20;

class BoundedLog {
  private readonly bytes = new Uint8Array(LOG_LIMIT);
  private used = 0;
  truncated = false;

  write(chunk: Uint8Array): void {
    const keep = Math.min(chunk.length, LOG_LIMIT - this.used);
    this.bytes.set(chunk.subarray(0, keep), this.used);
    this.used += keep;
    this.truncated ||= keep < chunk.length;
  }

  text(): string {
    const text = new TextDecoder().decode(this.bytes.subarray(0, this.used));
    return this.truncated ? `${text}\n[Compiler output exceeded the 4 MiB capture limit.]\n` : text;
  }
}

export interface RunResult {
  /** Size of the module's linear memory after the run; it only grows, so this is its peak. */
  memoryBytes: number;
  exitCode: number;
  stdout: string;
  stderr: string;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
}

/** Builds a directory tree from flat paths such as "include/stdio.h". */
export function treeFromFiles(files: Record<string, Uint8Array>): Tree {
  const root: Tree = new Map();
  for (const [path, data] of Object.entries(files)) {
    const parts = path.split("/").filter(Boolean);
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      let next = dir.get(part);
      if (!(next instanceof Directory)) {
        next = new Directory(new Map());
        dir.set(part, next);
      }
      dir = (next as Directory).contents as Tree;
    }
    dir.set(parts[parts.length - 1]!, new File(data));
  }
  return root;
}

export function readFile(tree: Tree, path: string): Uint8Array | undefined {
  let node: File | Directory | undefined;
  let dir: Tree = tree;
  for (const part of path.split("/").filter(Boolean)) {
    node = dir.get(part);
    if (node instanceof Directory) dir = node.contents as Tree;
  }
  return node instanceof File ? node.data : undefined;
}

export async function runLlvm(
  module: WebAssembly.Module,
  args: string[],
  mounts: Record<string, Tree>,
): Promise<RunResult> {
  // Raw byte collectors: a line-buffered stream would silently drop a final chunk without a trailing newline.
  const out = new BoundedLog();
  const err = new BoundedLog();
  const preopens = Object.entries(mounts).map(([name, tree]) => new PreopenDirectory(name, tree));
  const fds = [
    new OpenFile(new File(new Uint8Array(0))),
    new ConsoleStdout((b) => out.write(b)),
    new ConsoleStdout((b) => err.write(b)),
    ...preopens,
  ];
  const wasi = new WASI(["llvm", ...args], ["TMPDIR=/tmp"], fds, { debug: false });
  let written = 0n;
  const charge = (n: bigint) => {
    written += n;
    if (written > BigInt(HOST_WRITE_LIMIT)) throw new Error("Compiler files exceeded the 32 MiB write limit.");
  };
  const imports = wasi.wasiImport;
  for (const op of ["fd_write", "fd_pwrite"] as const) {
    const call = imports[op]!;
    imports[op] = (fd: number, ptr: number, count: number, ...tail: unknown[]) => {
      if (fd > 2) {
        const view = new DataView(wasi.inst.exports.memory.buffer);
        for (let i = 0; i < count; i++) charge(BigInt(view.getUint32(ptr + 8 * i + 4, true)));
      }
      return call(fd, ptr, count, ...tail);
    };
  }
  for (const op of ["fd_allocate", "fd_filestat_set_size"] as const) {
    const call = imports[op]!;
    imports[op] = (fd: number, offset: bigint, length?: bigint) => {
      charge(offset + (length ?? 0n));
      return length === undefined ? call(fd, offset) : call(fd, offset, length);
    };
  }
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: imports });
  let exitCode: number;
  try {
    exitCode = wasi.start(instance as never);
  } catch (e) {
    // LLVM reports fatal errors by aborting (a Wasm trap); surface that as a failed run.
    err.write(new TextEncoder().encode(`\nllvm aborted: ${e instanceof Error ? e.message : String(e)}`));
    exitCode = 134;
  }
  const memory = instance.exports["memory"] as WebAssembly.Memory | undefined;
  return { exitCode, memoryBytes: memory?.buffer.byteLength ?? 0, stdout: out.text(), stderr: err.text(), stdoutTruncated: out.truncated, stderrTruncated: err.truncated };
}
