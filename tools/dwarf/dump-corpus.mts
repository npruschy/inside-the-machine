// Compiles every corpus program that builds, then dumps its DWARF with the NATIVE llvm-dwarfdump so the
// TypeScript parser can be checked against it.  Output: build-out/corpus-elf/<name>.elf and
// build-out/dwarfdump/<name>.{info,line,frame}.txt
// usage: tsx tools/dwarf/dump-corpus.mts            (uses Docker image im-llvm-wasm)
//        DWARFDUMP=/path/to/llvm-dwarfdump tsx tools/dwarf/dump-corpus.mts
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { compileC, unpackSysroot } from "../../packages/toolchain/src/index";

const root = path.resolve(import.meta.dirname, "../..");
const assets = path.join(root, "apps/web/public/assets");
const outElf = path.join(root, "build-out/corpus-elf");
const outDump = path.join(root, "build-out/dwarfdump");
fs.mkdirSync(outElf, { recursive: true });
fs.mkdirSync(outDump, { recursive: true });

const llvm = await WebAssembly.compile(fs.readFileSync(path.join(assets, "llvm.wasm")));
const sysroot = unpackSysroot(new Uint8Array(fs.readFileSync(path.join(assets, "sysroot.bin"))));
const names: string[] = [];
for (const name of fs.readdirSync(path.join(root, "corpus")).sort()) {
  const meta = JSON.parse(fs.readFileSync(path.join(root, "corpus", name, "meta.json"), "utf8"));
  if (meta.kind === "compile-error" || meta.kind === "link-error") continue;
  const r = await compileC(llvm, sysroot, fs.readFileSync(path.join(root, "corpus", name, "main.c"), "utf8"));
  if (!r.ok || !r.elf) throw new Error(`${name}: ${r.rawLog}`);
  fs.writeFileSync(path.join(outElf, `${name}.elf`), r.elf);
  names.push(name);
}

const script = names.map((n) => ["info", "line", "frame"].map((k) => `"$D" --debug-${k} /t/${n}.elf > /t/${n}.${k}.txt`).join("; ")).join("\n");
if (process.env.DWARFDUMP) {
  for (const n of names) for (const k of ["info", "line", "frame"]) {
    fs.writeFileSync(path.join(outDump, `${n}.${k}.txt`), execFileSync(process.env.DWARFDUMP, [`--debug-${k}`, path.join(outElf, `${n}.elf`)]));
  }
} else {
  const volume = process.env.ITM_BUILD_VOLUME ?? "imwork";
  const image = process.env.ITM_LLVM_IMAGE ?? "im-llvm-wasm";
  const tmp = fs.mkdtempSync(path.join(root, "build-out/dwarf-"));
  try {
    for (const n of names) fs.copyFileSync(path.join(outElf, `${n}.elf`), path.join(tmp, `${n}.elf`));
    execFileSync("docker", ["run", "--rm", "-v", `${volume}:/work/state:ro`, "-v", `${tmp}:/t`, image, "sh", "-ec",
      `D=$(command -v llvm-dwarfdump)\n${script}`], { stdio: "inherit" });
    for (const n of names) for (const k of ["info", "line", "frame"]) fs.copyFileSync(path.join(tmp, `${n}.${k}.txt`), path.join(outDump, `${n}.${k}.txt`));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
console.log(`dumped ${names.length} programs to ${outDump}`);
