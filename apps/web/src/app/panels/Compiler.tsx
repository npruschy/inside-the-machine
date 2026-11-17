import { isUnavailable, type ElfBundle, type MaybeAvailable } from "@itm/trace";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";

function count<T>(v: MaybeAvailable<T[]>, what: string): string {
  return isUnavailable(v) ? `${what}: not available (${v.reason})` : `${v.length} ${what}`;
}

/** One line per stage of the bundle (the stages themselves are explored in a later phase). */
function describeStages(b: ElfBundle): string[] {
  const text = (v: MaybeAvailable<string>, what: string) => (isUnavailable(v) ? `${what}: not available (${v.reason})` : `${what}: ${v.split("\n").length} lines`);
  const d = b.debugInfo;
  return [
    count(b.stages.tokens, "tokens"),
    isUnavailable(b.stages.ast) ? `AST: not available (${b.stages.ast.reason})` : `AST: ${b.stages.ast.children.length} user declarations`,
    text(b.stages.llvmIr, "LLVM IR"),
    text(b.stages.assembly, "Assembly"),
    count(b.stages.disassembly, "instructions"),
    isUnavailable(d)
      ? `Debug info: not available (${d.reason})`
      : `Debug info: ${d.functions.length} functions, ${d.functions.reduce((n, f) => n + f.variables.length, 0)} variables, ${d.types.length} types, ${d.lineTable.length} line rows`,
    `Memory map: ${b.memoryLayout.regions.map((r) => r.name).join(", ")}`,
  ];
}

/** Compiler messages and explanations, the RV32IM verifier's report and the bundle's notices. */
export function Compiler() {
  const build = useApp((s) => s.build);
  if (!build) return <Panel id="compiler" title="Compiler"><Empty>Nothing has been compiled yet.</Empty></Panel>;
  const r = build.compile;
  return (
    <Panel id="compiler" title="Compiler">
      {r.explanations.length > 0 && <ul className="explanations">{r.explanations.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      <pre className="log" data-testid="compiler-log">{r.rawLog || "(no messages)"}</pre>
      {r.verify && (
        <p className={r.verify.ok ? "ok" : "bad"} data-testid="verify">
          RV32IM verifier: {r.verify.ok ? "OK" : "FAILED"} — {r.verify.instructionsChecked} instructions checked
          {r.verify.violations.map((v, i) => <span key={i}><br />{v.message}</span>)}
        </p>
      )}
      {build.ok && build.bundle.warnings.map((w, i) => <p key={i} className="muted">Warning: {w}</p>)}
      {build.ok && <ul className="stages small" data-testid="stages">{describeStages(build.bundle).map((l) => <li key={l}>{l}</li>)}</ul>}
      {r.objdump && (
        <details>
          <summary>Full disassembly (llvm-objdump)</summary>
          <pre className="log" data-testid="objdump">{r.objdump}</pre>
        </details>
      )}
    </Panel>
  );
}
