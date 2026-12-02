import { useEffect, useRef } from "react";
import type { Controller } from "./controller";
import { Icon } from "./Icon";
import { useApp } from "./store";

/** Shown when the next step would run code the student did not write: watch it all, or jump to their next line. */
export function LibraryPrompt({ controller }: { controller: Controller }) {
  const prompt = useApp((s) => s.libraryPrompt);
  const skip = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (prompt) skip.current?.focus({ preventScroll: true }); }, [prompt]);
  useEffect(() => {
    if (!prompt) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") controller.dismissLibrary(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prompt, controller]);
  if (!prompt) return null;
  const n = prompt.to - prompt.from - 1;
  const count = n.toLocaleString("en-US");
  const kind = prompt.kind;
  const until = prompt.reason === "input" ? "until the program asks you for input" : "before your next line of code";
  const title = kind === "before" ? "Your code has not started yet" : kind === "after" ? "Your code has finished" : "The next step is not your code";
  const skipLabel = kind === "before" ? "Skip to my first line" : kind === "after" ? "Skip to the end" : "Skip to my next line";
  return (
    <section className="lib-card" role="dialog" aria-label={title} data-testid="library-prompt" data-kind={kind}>
      <span className="lib-icon" aria-hidden="true"><Icon name={kind === "before" ? "flag" : kind === "after" ? "check" : "layers"} size={18} /></span>
      <div className="lib-text">
        <h2>{title}</h2>
        {kind === "before" && (
          <p>Before your first line, the C library runs <b>{count} instructions</b> of start-up code: it prepares memory and then calls <code>main</code>. Skip them to land on your first line, or run them all one by one as usual.</p>
        )}
        {kind === "after" && (
          <p>What comes next is the C library cleaning up and ending the program: <b>{count} instructions</b> that are not yours. Skip to the end of the program, or run them all one by one as usual.</p>
        )}
        {kind === "library" && (
          <p>It runs <b>{count} instructions</b> of code you did not write (the C library, for example <code>printf</code> or <code>scanf</code>) {until}. Skip them to land on your next line, or run them all one by one as usual.</p>
        )}
      </div>
      <div className="lib-actions">
        <button type="button" ref={skip} className="btn primary" onClick={() => void controller.answerLibrary(false)} data-testid="library-skip">
          {skipLabel}<Icon name="arrow-right" size={15} />
        </button>
        <button type="button" className="btn" onClick={() => void controller.answerLibrary(true)} data-testid="library-run">
          <Icon name="forward" size={14} />Run all {count} as usual
        </button>
      </div>
      <button type="button" className="lib-close" onClick={() => controller.dismissLibrary()} aria-label="Close">
        <Icon name="x" size={14} />
      </button>
    </section>
  );
}
