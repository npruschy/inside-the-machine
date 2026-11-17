import { useApp, type Mode, type Workspace } from "./store";
import type { Controller } from "./controller";
import { Brand } from "./Brand";
import { Icon } from "./Icon";
import { writePrefs } from "./prefs";

const VIEWS: [Workspace, string, "route" | "cpu" | "bug" | "layers", string][] = [
  ["story", "Journey", "route", "The guided story: from your code to the CPU"],
  ["world", "Machine", "cpu", "The computer from the inside, in 3D"],
  ["debugger", "Debugger", "bug", "Code, assembly, registers and memory in panels"],
  ["compiler", "Compiler", "layers", "Explore every compiler stage freely"],
];
const LEVELS: [Mode, string, string][] = [
  ["beginner", "Beginner", "Only the essentials: your code, variables and the machine"],
  ["intermediate", "Intermediate", "Adds assembly, addresses and more controls"],
  ["advanced", "Advanced", "Everything: registers, encoding, memory and compiler details"],
];

export function Header({ controller, onHelp }: { controller: Controller; onHelp: () => void }) {
  const compiler = useApp((s) => s.compiler);
  const mode = useApp((s) => s.mode);
  const workspace = useApp((s) => s.workspace);
  const codeHidden = useApp((s) => s.codeHidden);
  const busy = useApp((s) => s.busy);
  const compiling = compiler.phase === "compiling";
  return (
    <header className="top">
      <Brand onClick={() => useApp.setState({ intro: true })} />
      <div className="compile-group">
        {compiling
          ? <button type="button" id="cancel" className="btn" onClick={() => controller.cancelCompile()}>Cancel</button>
          : compiler.phase === "error" ? <button type="button" className="btn primary" onClick={() => void controller.start().catch(() => undefined)}>Retry compiler</button>
          : <button type="button" id="compile" className="btn primary" disabled={compiler.phase !== "ready" || busy} onClick={() => void controller.compileAndExplore()} title="Compile and run (Ctrl+Enter)">
            <Icon name="play" size={15} />Compile</button>}
        <span id="status" role="status" className={`pill ${compiler.tone}`} title={compiler.message}>{compiler.message}</span>
      </div>
      <nav className="views" aria-label="View">
        <fieldset className="tabs">
          <legend className="sr-only">View</legend>
          {VIEWS.map(([w, label, icon, help]) => (
            <label key={w} className={workspace === w ? "on" : ""} title={help}>
              <input type="radio" name="workspace" value={w} checked={workspace === w} onChange={() => useApp.setState({ workspace: w })} />
              <Icon name={icon} size={16} />{label}
            </label>
          ))}
        </fieldset>
      </nav>
      <div className="header-end">
        <label className="level" title={LEVELS.find((l) => l[0] === mode)![2]}>
          <span className="sr-only">Level</span>
          <select aria-label="Level" value={mode} onChange={(e) => { const m = e.target.value as Mode; useApp.setState({ mode: m }); writePrefs({ mode: m }); }}>
            {LEVELS.map(([m, label]) => <option key={m} value={m}>Level: {label}</option>)}
          </select>
        </label>
        <button type="button" className="btn icon-btn" title="Keyboard shortcuts (?)" onClick={(event) => { event.currentTarget.focus(); onHelp(); }}><span aria-hidden="true">?</span><span className="sr-only">Keyboard shortcuts</span></button>
        <button type="button" className={`btn icon-btn${codeHidden ? "" : " on"}`} aria-pressed={!codeHidden} title="Show or hide the code"
          onClick={() => { useApp.setState({ codeHidden: !codeHidden }); writePrefs({ codeHidden: !codeHidden }); }}>
          <Icon name="code" /><span className="sr-only">Code</span>
        </button>
      </div>
      {compiler.progress && <progress max={compiler.progress.total} value={compiler.progress.loaded} aria-label="Compiler download" />}
    </header>
  );
}
