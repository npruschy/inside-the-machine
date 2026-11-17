import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const MAX = { "llvm.wasm": 128 << 20, "sysroot.bin": 32 << 20 };

export function verifyAssets(directory) {
  const manifestPath = join(directory, "manifest.json");
  if (statSync(manifestPath).size > 16 * 1024) throw new Error("Compiler manifest is too large.");
  const raw = readFileSync(manifestPath);
  const manifest = JSON.parse(raw);
  if (!Array.isArray(manifest.assets) || manifest.assets.length !== 2) throw new Error("Invalid compiler manifest.");
  for (const [name, maximum] of Object.entries(MAX)) {
    const entry = manifest.assets.find((a) => a?.name === name);
    const file = join(directory, name);
    const size = statSync(file).size;
    if (!entry || size < 8 || size > maximum || size !== entry.bytes) throw new Error(`Invalid compiler asset length: ${name}.`);
    if (createHash("sha256").update(readFileSync(file)).digest("hex") !== entry.sha256) throw new Error(`Compiler asset digest mismatch: ${name}.`);
  }
  return raw;
}

export function verifyDistribution(directory, production) {
  verifyAssets(join(directory, "assets"));
  for (const name of ["index.html", "sw.js", "third-party-notices.txt"]) {
    if (!statSync(join(directory, name)).size) throw new Error(`Required file is empty: ${name}.`);
  }
  for (const name of readdirSync(directory)) {
    if (!["assets", "licenses", "index.html", "favicon.svg", "sw.js", "third-party-notices.txt"].includes(name)) {
      throw new Error(`Unexpected file in distribution: ${name}.`);
    }
  }
  if (production) {
    for (const name of readdirSync(join(directory, "assets")).filter((f) => f.endsWith(".js"))) {
      const js = readFileSync(join(directory, "assets", name), "utf8");
      if (/data-elf-b64|itm-test-source|itm\.compileTimeoutMs|gpuGeometries|dataset\["projection"\]/.test(js)) {
        throw new Error(`Test instrumentation leaked into production: ${name}.`);
      }
    }
  }
}
