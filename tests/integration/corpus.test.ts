import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, compile, execute } from "./support";

interface Meta {
  kind: "ok" | "trap" | "compile-error" | "link-error";
  exit?: number;
  trap?: string;
  message?: string;
  stdin?: string;
  maxSteps?: number;
}

const dir = path.join(ROOT, "corpus");
const names = fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isDirectory()).sort();
const read = (name: string, file: string) => fs.readFileSync(path.join(dir, name, file), "utf8");

describe("corpus", () => {
  it("has at least 40 programs, each with source, metadata and expected output", () => {
    expect(names.length).toBeGreaterThanOrEqual(40);
    for (const n of names) {
      for (const f of ["main.c", "meta.json", "expected.txt"]) expect(fs.existsSync(path.join(dir, n, f)), `${n}/${f}`).toBe(true);
    }
  });

  it.each(names)("%s", async (name) => {
    const meta = JSON.parse(read(name, "meta.json")) as Meta;
    const expected = read(name, "expected.txt");
    const built = await compile(read(name, "main.c"));

    if (meta.kind === "compile-error" || meta.kind === "link-error") {
      expect(built.ok, "the program must not compile").toBe(false);
      expect(built.stage).toBe(meta.kind === "compile-error" ? "compile" : "link");
      expect(built.elf).toBeUndefined();
      const text = [...built.explanations, built.rawLog].join("\n");
      expect(text).toMatch(new RegExp(meta.message!));
      expect(built.explanations.length, "a plain-language explanation is required").toBeGreaterThan(0);
      return;
    }

    expect(built.ok, `compilation failed:\n${built.rawLog}`).toBe(true);
    const run = execute(built.elf!, {
      stdin: meta.stdin ? read(name, meta.stdin) : "",
      machine: meta.maxSteps ? { maxSteps: meta.maxSteps } : undefined,
    });
    expect(run.stdout).toBe(expected);

    if (meta.kind === "ok") {
      expect(run.stop, run.machine.cpu.trap?.explanation).toBe("exited");
      expect(run.exitCode).toBe(meta.exit ?? 0);
    } else {
      const trap = run.machine.cpu.trap;
      expect(trap, "the program must stop with a trap").not.toBeNull();
      expect(trap!.kind).toBe(meta.trap);
      expect(trap!.explanation).toMatch(new RegExp(meta.message!));
    }
  });
});
