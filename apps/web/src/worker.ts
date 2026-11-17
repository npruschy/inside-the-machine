// Compilation worker. Everything here runs on the student's device; the only network access is the
// same-origin download of the static compiler assets, which are verified against their SHA-256.
import { optimizationPasses, type Sysroot, type WorkerReply, type WorkerRequest } from "@itm/toolchain";
import { buildElfBundle } from "./bundle";

import { loadCompilerAssets } from "./compiler-assets";

let llvm: WebAssembly.Module | undefined;
let sysroot: Sysroot | undefined;
/** Where the compiler assets are; relative to the page, so the site works under any path (e.g. /repo/). */
let assetBase = new URL("/assets/", self.location.href).href;

const post = (m: WorkerReply) => postMessage(m);

async function init(): Promise<void> {
  const t0 = performance.now();
  const loaded = await loadCompilerAssets(new URL(assetBase), post);
  llvm = loaded.llvm;
  sysroot = loaded.sysroot;
  post({ type: "ready", loadMs: performance.now() - t0 });
}

onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  try {
    if (req.type === "init") {
      if (req.assetBase) assetBase = req.assetBase;
      await init();
    } else if (req.type === "compile") {
      if (!llvm || !sysroot) throw new Error("compiler is not loaded yet");
      post({ type: "result", id: req.id, result: await buildElfBundle(llvm, sysroot, req.source, req.options) });
    } else if (req.type === "optimize") {
      if (!llvm || !sysroot) throw new Error("compiler is not loaded yet");
      post({ type: "result", id: req.id, result: await optimizationPasses(llvm, sysroot, req.source, req.functions) });
    }
  } catch (e) {
    post({ type: "error", id: req.type === "init" ? undefined : req.id, message: e instanceof Error ? e.message : String(e) });
  }
};
