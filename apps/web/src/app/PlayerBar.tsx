import { isEditing, shortcutBlocked } from "./shortcuts-target";
import { STATUS_TEXT, controlAvailability, emulatorStatus } from "@itm/viz";
import { useEffect, useState } from "react";
import { SPEEDS, type Controller } from "./controller";
import { Icon } from "./Icon";
import { InstructionStrip } from "./InstructionStrip";
import { Timeline } from "./Timeline";
import { useApp } from "./store";

const MARKERS = [["call", "call"], ["return", "return"], ["syscall", "system call"], ["trap", "error"]] as const;

/**
 * The player: one timeline, the few controls a student needs (back, forward, run, start), what the machine is doing
 * now in words, and a menu with the rest. A control is enabled only when its operation can do something.
 * Keyboard: ← → step, F5 run/pause, F10/F11 line/instruction, Shift+F10/F11 back, Ctrl+Enter compile.
 */
export function PlayerBar({ controller }: { controller: Controller }) {
  const view = useApp((s) => s.view);
  const busy = useApp((s) => s.busy);
  const running = useApp((s) => s.running);
  const speed = useApp((s) => s.speed);
  const hasLines = useApp((s) => s.program?.lines != null);
  const stale = useApp((s) => s.stale);
  const mode = useApp((s) => s.mode);
  const waiting = useApp((s) => s.waitingInput);
  const breakpoints = useApp((s) => s.breakpoints.length);
  const mark = useApp((s) => s.mark);
  const workspace = useApp((s) => s.workspace);
  const granularity = useApp((s) => s.granularity[workspace === "world" ? "world" : "debugger"]);
  const includeLibrary = useApp((s) => s.includeLibrary);
  const [kind, setKind] = useState<(typeof MARKERS)[number][0]>("call");

  const state = { step: view?.step ?? 0, frontier: view?.frontier ?? 0, finished: view?.finished ?? false, busy, running, waitingInput: waiting, hasLines, breakpoints, mark };
  const ok = controlAvailability(state);
  const status = emulatorStatus({ ...state, trapped: view?.trap != null, stepLimit: view?.stop === "step-limit" });
  const by = granularity === "line" && hasLines ? "line" : "instr";
  const canForward = by === "line" ? ok.stepLine : ok.stepInstr;
  const canBack = by === "line" ? ok.backLine : ok.backInstr;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e) || isEditing(e) || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      const st = useApp.getState();
      if (!st.view || (st.busy && !st.running)) return;
      const name = `${e.shiftKey ? "Shift+" : ""}${e.key}`;
      if (name === "F5") { e.preventDefault(); if (st.running) controller.pause(); else void controller.run(); return; }
      if (name === "Shift+F5") { e.preventDefault(); if (st.running) controller.pause(); else void controller.backToPoint(); return; }
      if (["F11", "Shift+F11", "F10", "Shift+F10", "F8"].includes(name) && st.autoplay) useApp.setState({ autoplay: false });
      if (name === "F11") { e.preventDefault(); void controller.stepInstruction(); return; }
      if (name === "Shift+F11") { e.preventDefault(); void controller.backInstruction(); return; }
      if (name === "F10") { e.preventDefault(); void controller.stepLine(); return; }
      if (name === "Shift+F10") { e.preventDefault(); void controller.backLine(); return; }
      if (name === "F8") { e.preventDefault(); void controller.stepOver(); return; }
      // Arrows step when nothing else has the keyboard (sliders and text fields keep their own arrows).
      // (A focused button does not use the arrows, so they keep stepping after a click on a control.)
      const idle = document.activeElement === document.body || document.activeElement?.tagName === "BUTTON";
      if (idle && !e.composedPath().some((item) => item instanceof Element && item.matches('[role="separator"]')) && (e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        void (e.key === "ArrowRight" ? controller.forwardStep() : controller.backStep());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controller]);

  const idle = !!view && !busy && !running;
  const setBy = (g: "instr" | "line") => useApp.setState((s) => ({ granularity: { ...s.granularity, [workspace === "world" ? "world" : "debugger"]: g } }));
  return (
    <footer className="player" role="toolbar" aria-label="Playback controls" data-idle={idle || (!view && !busy)} data-status={status} data-granularity={by}>
      {view && <Timeline />}
      <div className="player-row">
        <div className="transport">
          <button type="button" className="btn icon-btn" data-cmd="reset" disabled={!view || !ok.reset} onClick={() => void controller.reset()} title="Back to the start of the program">
            <Icon name="restart" /><span className="sr-only">Start</span>
          </button>
          <button type="button" className="btn" data-cmd="back" disabled={!view || !canBack} onClick={() => void controller.backStep()} title={`Step back one ${by === "line" ? "line" : "instruction"} (←)`}>
            <Icon name="back" />Back
          </button>
          <button type="button" className="btn primary big" data-cmd="forward" disabled={!view || !canForward} onClick={() => void controller.forwardStep()} title={`Step forward one ${by === "line" ? "line" : "instruction"} (→)`}>
            Forward<Icon name="forward" />
          </button>
          {running
            ? <button type="button" className="btn" data-cmd="pause" onClick={() => controller.pause()} title="Pause (F5)"><Icon name="pause" />Pause</button>
            : <button type="button" className="btn" data-cmd="run" disabled={!view || !ok.run} onClick={() => void controller.run()} title="Run to a breakpoint or the end (F5)"><Icon name="fast" />Run</button>}
          {mode !== "beginner" && hasLines && (
            <fieldset className="seg" data-testid="granularity">
              <legend className="sr-only">Each step moves by</legend>
              <label className={by === "instr" ? "on" : ""} title="Each step is one machine instruction"><input type="radio" name="granularity" value="instr" checked={by === "instr"} onChange={() => setBy("instr")} />Instruction</label>
              <label className={by === "line" ? "on" : ""} title="Each step is one line of C"><input type="radio" name="granularity" value="line" checked={by === "line"} onChange={() => setBy("line")} />C line</label>
            </fieldset>
          )}
          <label className="speed" title="Speed of the animations and of Run">
            <span className="sr-only">Speed</span>
            <select aria-label="Speed" value={speed} onChange={(e) => useApp.setState({ speed: Number(e.target.value) })}>
              {SPEEDS.map((s, i) => <option key={s.label} value={i}>Speed: {s.label}</option>)}
            </select>
          </label>
          {view && <span className="mono counter" data-testid="step">step {view.step} / {view.frontier}{view.finished ? "" : "+"}</span>}
          <span className={`pill emu-status s-${status}`} role="status" data-testid="emu-status">{STATUS_TEXT[status]}</span>
          {stale && <span className="pill bad">The code changed: compile again</span>}
        </div>
        <InstructionStrip />
        {mode !== "beginner" && view && (
          <details className="menu more" data-testid="more-menu">
            <summary title="More controls"><Icon name="more" /><span className="sr-only">More</span></summary>
            <div className="menu-pop" role="group" aria-label="More controls">
              {hasLines && <button type="button" className="btn" data-cmd="step-over" disabled={!ok.stepOver} onClick={() => void controller.stepOver()} title="Next line of this function: calls run in one go (F8)">Step over the call</button>}
              <button type="button" className="btn" data-cmd="back-point" disabled={!ok.backToPoint} onClick={() => void controller.backToPoint()} title="Go back to the previous breakpoint or mark (Shift+F5)">Back to a point</button>
              {mark === null
                ? <button type="button" className="btn" data-cmd="mark" disabled={!idle} onClick={() => controller.setMark(view.step)} title="Mark this step to compare it with others or return to it"><Icon name="flag" size={15} />Mark this step</button>
                : <div className="row"><button type="button" className="btn" data-cmd="goto-mark" disabled={!idle} onClick={() => void controller.goTo(mark)}><Icon name="flag" size={15} />Go to the mark ({mark})</button>
                  <button type="button" className="btn icon-btn" data-cmd="unmark" onClick={() => controller.setMark(null)} aria-label="Remove the mark"><Icon name="x" size={15} /></button></div>}
              <div className="row">
                <label className="small">Jump to
                  <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Marker type">
                    {MARKERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </label>
                <button type="button" className="btn" data-cmd="marker-prev" disabled={!idle} onClick={() => void controller.jumpToMarker(kind, -1)}>◂ previous</button>
                <button type="button" className="btn" data-cmd="marker-next" disabled={!idle} onClick={() => void controller.jumpToMarker(kind, 1)}>next ▸</button>
              </div>
              {mode === "advanced" && (
                <label className="check" title="By default, stepping runs the C library (printf, malloc…) in one go">
                  <input type="checkbox" checked={includeLibrary} onChange={(e) => useApp.setState({ includeLibrary: e.target.checked })} /> Also step through the C library code
                </label>
              )}
            </div>
          </details>
        )}
      </div>
    </footer>
  );
}
