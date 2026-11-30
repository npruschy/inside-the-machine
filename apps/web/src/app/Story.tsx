import { isEditing, shortcutBlocked } from "./shortcuts-target";
import { useEffect, useRef, useState } from "react";
import { SelectionBar, StageBody } from "./compiler/CompilerView";
import { Terms } from "./Glossary";
import { Icon } from "./Icon";
import { PARTS } from "./three/unit-info";
import { StagesDemo } from "./StagesDemo";
import { set, useApp, type Stage } from "./store";

interface Chapter {
  id: string;
  /** Short name on the progress rail. */
  rail: string;
  title: string;
  /** The tool that does this step. */
  tool: string;
  /** What happens, in one or two sentences. */
  text: string;
  /** Why the student should care. */
  why: string;
  stage?: Stage;
  /** Something to try on this chapter: the story is interactive. */
  try: string;
}

/** The journey of a program: from the text the student typed to the electrons of a CPU. Every chapter shows the real artifact. */
export const CHAPTERS: Chapter[] = [
  { id: "source", rail: "Source", title: "Your program", tool: "Editor", stage: undefined,
    text: "This is just text. A processor cannot run it: it only understands numbers.",
    why: "Everything that follows is the work needed to turn these characters into something a machine can execute.",
    try: "Select part of the code in the editor: it will light up in every later chapter." },
  { id: "tokens", rail: "Tokens", title: "Cutting the text into tokens", tool: "Clang · lexer", stage: "tokens",
    text: "The compiler reads your text and cuts it into the smallest meaningful pieces: keywords, names, numbers and symbols.",
    why: "Spaces and comments disappear here. Click any token to see where it lands in the next steps.",
    try: "Click a token." },
  { id: "ast", rail: "Tree", title: "Building the syntax tree", tool: "Clang · parser", stage: "ast",
    text: "The tokens are arranged into a tree that mirrors the structure of the program: functions, statements, expressions.",
    why: "The tree is how the compiler understands what you meant. Selecting code highlights its node.",
    try: "Select an expression in the editor, or open a tree node." },
  { id: "ir", rail: "LLVM IR", title: "Translating to LLVM IR", tool: "Clang · code generator", stage: "ir",
    text: "The tree becomes LLVM IR, a representation that several processor backends understand.",
    why: "The instruction set is selected later. Some IR details already reflect the target, such as pointer width and data layout.",
    try: "Click an IR line to find its C code." },
  { id: "opt", rail: "Optimize", title: "Optimizing", tool: "LLVM · -O2 passes", stage: "opt",
    text: "Dozens of passes rewrite the IR to make it smaller and faster, one transformation at a time.",
    why: "Explore a separate -O2 compilation. The program you step through below still comes from the default -O0 build.",
    try: "Press Generate, then pick a pass to see what it removed." },
  { id: "asm", rail: "Assembly", title: "Choosing machine instructions", tool: "LLVM · RISC-V backend", stage: "asm",
    text: "The backend translates the IR into RISC-V instructions, written as readable text.",
    why: "From here on every operation is something this CPU can really do: add, load, store, branch.",
    try: "Click an instruction to see the C line it came from." },
  { id: "machine", rail: "Machine code", title: "Encoding and linking", tool: "Assembler · linker (lld)", stage: "machine",
    text: "The assembler encodes each instruction as 32 bits and the linker gives it an address in memory.",
    why: "This is the program as the CPU will see it: bytes at addresses. Each instruction is one 32-bit word.",
    try: "Click a row: the matching C code lights up in the editor." },
  { id: "load", rail: "Memory", title: "Loading into memory", tool: "Loader", stage: "load",
    text: "The loader copies the program into memory, section by section. Nothing has run yet.",
    why: "Code, constants, globals, heap and stack all get their own region. Some addresses are forbidden on purpose.",
    try: "Press Load step by step and watch each section find its place." },
  { id: "run", rail: "Run", title: "Now the CPU takes over", tool: "RV32IM emulator", stage: undefined,
    text: "The processor repeats one cycle: fetch the instruction, decode it, execute it and write the result.",
    why: "Step through your program in 3D, watch data travel through the datapath, and rewind whenever you like.",
    try: "Press the right arrow once the machine opens." },
];

export function Story({ onRun, onTour }: { onRun: () => void; onTour: () => void }) {
  const chapter = useApp((s) => s.chapter);
  const build = useApp((s) => s.build);
  const compiling = useApp((s) => s.compiler.phase === "compiling");
  const index = useApp((s) => s.compilerIndex);
  const program = useApp((s) => s.program);
  const source = useApp((s) => s.source);
  const [dir, setDir] = useState<"fwd" | "back">("fwd");
  const root = useRef<HTMLElement>(null);

  const ready = build?.ok === true && index !== null;
  const last = CHAPTERS.length - 1;
  const go = (to: number) => {
    const next = Math.max(0, Math.min(last, to));
    if (next === chapter) return;
    if (next > 0 && !ready) return;
    setDir(next > chapter ? "fwd" : "back");
    const st = CHAPTERS[next]!.stage;
    set({ chapter: next, ...(st ? { stage: st } : {}) });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e) || isEditing(e) || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("input, textarea, select, [contenteditable=true], [data-editor]") || e.altKey || e.ctrlKey || e.metaKey)) return;
      if (e.key === "ArrowRight") { e.preventDefault(); if (chapter === last) onRun(); else go(chapter + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(chapter - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => { root.current?.querySelector<HTMLElement>(".chapter-body")?.scrollTo?.({ top: 0 }); }, [chapter]);

  const ch = CHAPTERS[chapter]!;
  const progress = chapter / last;
  return (
    <section className="panel story" aria-label="The journey of your program" ref={root}>
      <nav className="rail" aria-label="Chapters">
        <div className="rail-track"><i className="rail-fill" style={{ width: `${progress * 100}%` }} /></div>
        <ol>
          {CHAPTERS.map((c, i) => (
            <li key={c.id}>
              <button type="button" className={"rail-dot" + (i === chapter ? " on" : i < chapter ? " done" : "")} aria-current={i === chapter ? "step" : undefined}
                disabled={i > 0 && !ready} onClick={() => go(i)} data-chapter={c.id}>
                <b>{i < chapter ? <Icon name="check" size={11} /> : i + 1}</b>
                <span>{c.rail}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className={`chapter dir-${dir}`} key={ch.id} data-testid="chapter" data-chapter={ch.id}>
        <header className="chapter-head">
          <p className="kicker"><span>Chapter {chapter + 1} of {CHAPTERS.length}</span><i /><span className="tool">{ch.tool}</span></p>
          <h2 className="chapter-title">{ch.title}</h2>
          <p className="narration"><Terms text={ch.text} /></p>
          <p className="why"><Icon name="info" size={14} /><span><Terms text={ch.why} /></span></p>
          <p className="try"><b>Try</b>{ch.try}</p>
        </header>
        <div className="chapter-body">
          {ch.id === "source" && (
            <div className="source-card">
              {compiling && <div className="compiling" role="status"><i /><span>Compiling with real Clang and LLVM, inside your browser…</span></div>}
              {!compiling && !build && <p className="muted">Write or paste some C in the editor, then press <b>Compile</b>.</p>}
              {!compiling && build && !build.ok && <p className="bad" role="alert">The build failed. Fix the errors listed under the editor and compile again.</p>}
              {ready && (
                <div className="stats" role="status">
                  <div><b>{source.split("\n").length}</b><span>lines of C</span></div>
                  <div><b>{program?.disassembly.length ?? "…"}</b><span>machine instructions</span></div>
                  <div><b>{build.bundle.elf.length}</b><span>bytes in the ELF file</span></div>
                </div>
              )}
              <ol className="roadmap" aria-label="What is going to happen">
                {CHAPTERS.slice(1).map((c, i) => <li key={c.id} style={{ animationDelay: `${i * 90 + 200}ms` }}><b>{i + 1}</b>{c.rail}</li>)}
              </ol>
            </div>
          )}
          {ch.stage && ready && (
            <>
              {ch.stage !== "opt" && ch.stage !== "load" && <SelectionBar />}
              <StageBody stage={ch.stage} />
            </>
          )}
          {ch.id === "run" && (
            <div className="run-card">
              <StagesDemo />
              <ul className="parts-grid" aria-label="The parts of the machine">
                {PARTS.map((p, i) => <li key={p.id} style={{ animationDelay: `${i * 70 + 150}ms` }}><b>{i + 1}</b><span>{p.title}</span><small>{p.text.split(". ")[0]!.replace(/\.$/, "")}.</small></li>)}
              </ul>
              <button type="button" className="cta primary" onClick={onRun} data-testid="run-on-cpu">Run it on the CPU <Icon name="arrow-right" size={16} /></button>
              <button type="button" className="link" onClick={onTour} data-testid="story-tour">Or take the components tour first</button>
            </div>
          )}
        </div>
      </div>

      <footer className="chapter-nav">
        <button type="button" className="btn" disabled={chapter === 0} onClick={() => go(chapter - 1)} data-testid="story-back"><Icon name="arrow-left" size={15} />Back</button>
        <span className="hint" aria-hidden="true">← → to move</span>
        {chapter === last
          ? <button type="button" className="btn primary" onClick={onRun}>Run it on the CPU<Icon name="arrow-right" size={15} /></button>
          : <button type="button" className="btn primary" disabled={!ready} onClick={() => go(chapter + 1)} data-testid="story-next">{ready ? "Next" : compiling ? "Compiling…" : "Compile to begin"}<Icon name="arrow-right" size={15} /></button>}
        <button type="button" className="link" disabled={!ready} onClick={onRun}>Skip to the machine</button>
      </footer>
    </section>
  );
}
