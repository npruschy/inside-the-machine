// Generates corpus/<name>/expected.txt for programs whose meta says "expected": "host", by compiling the
// same C natively on the host and running it. The expected output therefore never comes from our own
// compiler or emulator.  usage: tsx tools/corpus/gen-expected.mts
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "../../corpus");
let n = 0;
for (const name of fs.readdirSync(root).sort()) {
  const dir = path.join(root, name);
  if (!fs.statSync(dir).isDirectory()) continue;
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
  if (meta.expected !== "host") continue;
  const bin = path.join("/tmp", `itm-corpus-${name}`);
  const cc = spawnSync("clang", ["-O0", "-w", path.join(dir, "main.c"), "-o", bin], { encoding: "utf8" });
  if (cc.status !== 0) throw new Error(`${name}: host compile failed\n${cc.stderr}`);
  const input = meta.stdin ? fs.readFileSync(path.join(dir, meta.stdin)) : Buffer.alloc(0);
  const run = spawnSync(bin, [], { input, encoding: "utf8" });
  const want = meta.hostExit ?? 0;
  if (run.status !== want) throw new Error(`${name}: host exit ${run.status}, expected ${want}`);
  fs.writeFileSync(path.join(dir, "expected.txt"), run.stdout);
  n++;
}
console.log(`generated expected output for ${n} programs from the host compiler`);
