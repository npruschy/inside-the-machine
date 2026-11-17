import type { StageMatch } from "@itm/viz";
import { useApp, type Stage } from "../store";
import { Empty } from "../panels/Panel";
import { AstStage } from "./AstStage";
import { LoadStage } from "./LoadStage";
import { MachineStage } from "./MachineStage";
import { OptimizationStage } from "./OptimizationStage";
import { TextStage } from "./TextStage";
import { TokensStage } from "./TokensStage";
import { nodeLabel } from "./labels";

export const STAGES: { id: Stage; label: string; help: string }[] = [
  { id: "tokens", label: "Tokens", help: "The lexer cuts the text into tokens: keywords, names, numbers and symbols." },
  { id: "ast", label: "AST", help: "The parser arranges the tokens into a tree that mirrors the structure of the program." },
  { id: "ir", label: "LLVM IR", help: "The tree becomes LLVM's intermediate language, independent of any processor (unoptimized, -O0)." },
  { id: "opt", label: "Optimizations", help: "The -O2 passes rewrite the IR one at a time; here you see what each one changed." },
  { id: "asm", label: "Assembly", help: "The IR becomes RISC-V instructions as text, with the directives the assembler reads." },
  { id: "machine", label: "Machine code", help: "The assembler and linker produce the final bytes, each instruction at its address." },
  { id: "load", label: "Loading", help: "The loader copies the sections of the ELF file to their memory addresses before anything runs." },
];

function badge(m: StageMatch | undefined): string {
  if (!m) return "";
  return m.rows.length > 0 ? String(m.rows.length) : "—";
}

/** What the student selected in the source, and where it sits in the tree. */
export function SelectionBar() {
  const index = useApp((s) => s.compilerIndex);
  const linked = useApp((s) => s.linked);
  const stale = useApp((s) => s.stale);
  if (!index) return null;
  const node = linked?.path.at(-1);
  return (
    <div className="selection-bar" data-testid="selection">
      {stale ? <span className="bad">The code changed since the last build: compile again to link the stages to it.</span>
        : !linked ? <span className="muted">Select an expression in the editor, or click a token, a tree node or an instruction: it lights up in every stage.</span>
          : <>
            <span>Selection: <code className="mono">{index.src.slice(linked.range).replace(/\s+/g, " ").slice(0, 80)}</code></span>
            {node ? <span className="muted"> — {nodeLabel(node)} (line {index.src.lineAt(linked.range.start)})</span> : <span className="muted"> — outside any tree node (a comment or whitespace)</span>}
          </>}
    </div>
  );
}

/** The content of one compiler stage. */
export function StageBody({ stage }: { stage: Stage }) {
  return (
    <div className="stage-body" id="stage-panel" role="tabpanel" aria-labelledby={`tab-${stage}`}>
      {stage === "tokens" && <TokensStage />}
      {stage === "ast" && <AstStage />}
      {stage === "ir" && <TextStage which="ir" />}
      {stage === "asm" && <TextStage which="asm" />}
      {stage === "machine" && <MachineStage />}
      {stage === "opt" && <OptimizationStage />}
      {stage === "load" && <LoadStage />}
    </div>
  );
}

/** The compiler, stage by stage, every stage linked to the source selection (the free-exploration view). */
export function CompilerView() {
  const stage = useApp((s) => s.stage);
  const index = useApp((s) => s.compilerIndex);
  const linked = useApp((s) => s.linked);
  if (!index) return <section className="panel compiler-view"><div className="panel-body"><Empty>Compile a program to see how the compiler transforms it.</Empty></div></section>;

  const counts: Partial<Record<Stage, string>> = linked
    ? { tokens: linked.tokens.length ? String(linked.tokens.length) : "—", ast: linked.path.length ? "1" : "—", ir: badge(linked.ir), asm: badge(linked.asm), machine: badge(linked.machine) }
    : {};
  const current = STAGES.find((s) => s.id === stage)!;
  return (
    <section className="panel compiler-view" aria-label="Compiler stages">
      <div role="tablist" aria-label="Stages" className="stage-tabs">
        {STAGES.map((s, i) => (
          <button key={s.id} type="button" role="tab" id={`tab-${s.id}`} aria-selected={stage === s.id} aria-controls="stage-panel"
            className={stage === s.id ? "on" : ""} onClick={() => useApp.setState({ stage: s.id })}
            onKeyDown={(e) => {
              const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              if (!d) return;
              const next = STAGES[(i + d + STAGES.length) % STAGES.length]!;
              useApp.setState({ stage: next.id });
              document.getElementById(`tab-${next.id}`)?.focus();
            }}>
            <span className="step">{i + 1}</span> {s.label}{counts[s.id] !== undefined && <span className="count" data-count={s.id}>{counts[s.id]}</span>}
          </button>
        ))}
      </div>
      <SelectionBar />
      <p className="stage-help muted">{current.help}</p>
      <StageBody stage={stage} />
    </section>
  );
}
