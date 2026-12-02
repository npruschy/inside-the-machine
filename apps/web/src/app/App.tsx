import { isEditing, shortcutBlocked } from "./shortcuts-target";
import { ErrorBoundary, GraphicsFallback } from "./ErrorBoundary";
import { lazy, Suspense, useEffect, useState } from "react";
import { CompilerView } from "./compiler/CompilerView";
import { ControllerContext } from "./context";
import { Editor } from "./Editor";
import type { Controller } from "./controller";
import { Header } from "./Header";
import { PlayerBar } from "./PlayerBar";
import { Assembly } from "./panels/Assembly";
import { Compiler } from "./panels/Compiler";
import { Console } from "./panels/Console";
import { Datapath } from "./panels/Datapath";
import { Heap } from "./panels/Heap";
import { MachineCode } from "./panels/MachineCode";
import { Memory } from "./panels/Memory";
import { Registers } from "./panels/Registers";
import { Stack } from "./panels/Stack";
import { Splitter } from "./Splitter";
import { PANELS, useApp } from "./store";
import { Tour } from "./Tour";
import { FinishCard } from "./FinishCard";
import { LibraryPrompt } from "./LibraryPrompt";
import { LegalDialog } from "./Legal";
import { Shortcuts } from "./Shortcuts";
import { TourMode } from "./TourMode";
import { Story } from "./Story";
import { Welcome } from "./Welcome";

/** three.js is only downloaded when the 3D world is opened. */
const World3D = lazy(() => import("./three/World3D"));

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Data for the end-to-end tests (the built ELF and timings); not visible. */
function TestProbe() {
  const build = useApp((s) => s.build);
  const loadMs = useApp((s) => s.compiler.loadMs);
  const ok = build?.ok ? build : null;
  return (
    <div id="elf" hidden data-load-ms={loadMs ?? undefined}
      data-elf-b64={ok ? toBase64(ok.bundle.elf) : undefined}
      data-elf-bytes={ok ? ok.bundle.elf.length : undefined}
      data-timings={build ? JSON.stringify(build.compile.timingsMs) : undefined} />
  );
}

/** What the student cares about while the machine runs: their variables, memory they asked for, and the output. */
function StatePanel() {
  const mode = useApp((s) => s.mode);
  const hasHeap = useApp((s) => !!s.view && (s.view.heap.live.length > 0 || s.view.heap.freed.length > 0 || s.view.warnings.length > 0));
  return (
    <aside className="col state" aria-label="Program state">
      <Stack />
      {hasHeap && <Heap />}
      <Console />
      {mode === "advanced" && <Registers />}
    </aside>
  );
}

export function App({ controller }: { controller: Controller }) {
  const mode = useApp((s) => s.mode);
  const error = useApp((s) => s.error);
  const build = useApp((s) => s.build);
  const workspace = useApp((s) => s.workspace);
  const [help, setHelp] = useState(false);
  const tourMode = useApp((s) => s.workspace === "tour");
  const codeTab = useApp((s) => s.codeTab);
  const codeHidden = useApp((s) => s.codeHidden);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e) || e.repeat) return;
      if (e.key === "?" && !isEditing(e) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setHelp(true);
      }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey && useApp.getState().compiler.phase === "ready") {
        e.preventDefault();
        void controller.compileAndExplore();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller]);
  const toDebugger = () => useApp.setState({ workspace: "debugger", parts: null });
  const panels = PANELS[mode];
  const showCompiler = workspace !== "world" && workspace !== "story" && (panels.has("compiler") || workspace === "compiler" || (build !== null && !build.ok));
  const failed = build !== null && !build.ok;
  if (tourMode) return <ControllerContext.Provider value={controller}><ErrorBoundary fallback={<GraphicsFallback toDebugger={toDebugger} />}><TourMode controller={controller} /></ErrorBoundary><LegalDialog /><Shortcuts open={help} setOpen={setHelp} />{import.meta.env.MODE === "test" && <TestProbe />}</ControllerContext.Provider>;
  return (
    <ControllerContext.Provider value={controller}>
      <div className={`app ws-${workspace} level-${mode}${codeHidden ? " code-hidden" : ""}`}>
        <Header controller={controller} onHelp={() => setHelp(true)} />
        <Shortcuts open={help} setOpen={setHelp} />
        <LegalDialog />
        {(workspace === "world" || workspace === "debugger") && <FinishCard controller={controller} />}
        {(workspace === "world" || workspace === "debugger") && <LibraryPrompt controller={controller} />}
        {error && <p className="bad banner" role="alert">{error}</p>}
        <main className="stage">
          <div className="col code">
            {workspace === "world" && (
              <div className="code-tabs" role="tablist" aria-label="Left panel">
                <button type="button" role="tab" aria-selected={codeTab === "c"} className={codeTab === "c" ? "on" : ""} onClick={() => useApp.setState({ codeTab: "c" })}>C code</button>
                <button type="button" role="tab" aria-selected={codeTab === "asm"} className={codeTab === "asm" ? "on" : ""} onClick={() => useApp.setState({ codeTab: "asm" })}>Assembly</button>
              </div>
            )}
            <section className={"panel editor-panel" + (workspace === "world" && codeTab === "asm" ? " tab-hidden" : "")} aria-label="C code">
              <Editor controller={controller} />
            </section>
            {workspace === "world" && codeTab === "asm" && <Assembly />}
            {workspace === "debugger" && panels.has("console") && <Console />}
            {(showCompiler || ((workspace === "world" || workspace === "story") && failed)) && <Compiler />}
          </div>
          <Splitter />
          {workspace === "story" && <Story onRun={() => controller.runOnCpu()} onTour={() => useApp.setState({ workspace: "tour", parts: 0, tourFrom: "story", camera: "general" })} />}
          {workspace === "compiler" && <CompilerView />}
          {workspace === "world" && (
            <>
              <ErrorBoundary fallback={<GraphicsFallback toDebugger={toDebugger} />}><Suspense fallback={<section className="panel world"><p className="world-fallback">Loading the 3D world…</p></section>}><World3D /></Suspense></ErrorBoundary>
              <StatePanel />
            </>
          )}
          {workspace === "debugger" && (
            <>
              {panels.has("assembly") && (
                <div className="col asm-col">
                  <Assembly />
                  {panels.has("machine") && <MachineCode />}
                  {panels.has("datapath") && <Datapath />}
                  {panels.has("memory") && <Memory />}
                </div>
              )}
              <div className="col state">
                {panels.has("stack") && <Stack />}
                {panels.has("registers") && <Registers />}
                {panels.has("heap") && <Heap />}
              </div>
            </>
          )}
        </main>
        {workspace !== "compiler" && workspace !== "story" && <PlayerBar controller={controller} />}
        {workspace === "world" && <Tour controller={controller} />}
        <Welcome controller={controller} />
        {import.meta.env.MODE === "test" && <TestProbe />}
      </div>
    </ControllerContext.Provider>
  );
}
