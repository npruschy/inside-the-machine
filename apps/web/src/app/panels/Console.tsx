import { useEffect, useRef, useState } from "react";
import { useController } from "../context";
import { useApp } from "../store";
import { Panel } from "./Panel";

/**
 * The program's output up to the current step (as plain text: React escapes it, nothing is parsed as HTML),
 * the end state, and a line input when the program waits for stdin.
 */
export function Console() {
  const controller = useController();
  const view = useApp((s) => s.view);
  const waiting = useApp((s) => s.waitingInput);
  const echo = useApp((s) => s.inputEcho);
  const [line, setLine] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const out = useRef<HTMLPreElement>(null);

  useEffect(() => { if (waiting) input.current?.focus(); }, [waiting]);
  useEffect(() => { if (out.current) out.current.scrollTop = out.current.scrollHeight; }, [view?.output.stdout, view?.output.stderr]);

  const ended = view && view.finished && view.step >= view.frontier;
  return (
    <Panel id="console" title="Console">
      <pre className={"console" + ((view?.output.stdout ?? "") === "" ? " empty" : "")} ref={out} data-testid="stdout" aria-live="polite">{view?.output.stdout ?? ""}</pre>
      {(view?.output.stdout ?? "") === "" && !view?.output.stderr && !waiting && !echo && <p className="console-none">Nothing printed yet.</p>}
      {view?.output.stderr && <pre className="console stderr" data-testid="stderr">{view.output.stderr}</pre>}
      {echo && <p className="muted small">Input sent: <span className="mono">{JSON.stringify(echo)}</span></p>}
      {waiting && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); const t = line; setLine(""); void controller.sendInput(t); }}>
          <label htmlFor="stdin">The program is waiting for input:</label>
          <input id="stdin" ref={input} className="mono grow" value={line} onChange={(e) => setLine(e.target.value)} autoComplete="off" />
          <button type="submit">Send</button>
          <button type="button" onClick={() => void controller.closeInput()} title="End of input (EOF): further reads return 0 bytes">EOF</button>
        </form>
      )}
      {ended && view.trap && <p className="bad" role="alert" data-testid="trap">{view.trap.explanation}</p>}
      {ended && !view.trap && view.state.exitCode !== null && (
        <p className={"console-exit " + (view.state.exitCode === 0 ? "ok" : "bad")} data-testid="exit">The program finished with exit code {view.state.exitCode}.</p>
      )}
      {ended && !view.trap && view.state.exitCode === null && view.stop === "step-limit" && (
        <p className="bad" data-testid="exit">The instruction limit was reached: is there an infinite loop?</p>
      )}
    </Panel>
  );
}
