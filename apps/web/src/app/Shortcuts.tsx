import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { set } from "./store";

const KEYS: [string, string][] = [
  ["→  /  ←", "Next or previous stage; at the end of an instruction, the next or previous instruction"],
  ["F11  /  Shift+F11", "Run or undo one whole instruction"],
  ["F10  /  Shift+F10", "Run or undo one line of C"],
  ["F8", "Step over a function call"],
  ["F5", "Run until a breakpoint or the end; pause"],
  ["Ctrl+Enter", "Compile"],
  ["1 – 6", "Camera views in the machine"],
  ["C", "Make the camera follow the instruction"],
  ["?", "Show this help"],
];

/** A keyboard cheat sheet that opens with "?" (not while typing) and from a button in the header. */
export function Shortcuts({ open, setOpen }: { open: boolean; setOpen: (v: boolean) => void }) {
  if (!open) return null;
  return (
    <Dialog className="shortcuts-backdrop" dismiss={() => setOpen(false)} clickOutside aria-label="Keyboard shortcuts">
      <div className="shortcuts">
        <header><h2>Keyboard shortcuts</h2><button type="button" className="btn icon-btn" onClick={() => setOpen(false)} aria-label="Close"><Icon name="x" size={15} /></button></header>
        <dl>{KEYS.map(([k, d]) => <div key={k}><dt><kbd>{k}</kbd></dt><dd>{d}</dd></div>)}</dl>
        <p className="shortcuts-legal">© 2026 Noah Pruschy. All rights reserved. <button type="button" className="link" onClick={() => { setOpen(false); set({ legal: "terms" }); }}>Terms</button> · <button type="button" className="link" onClick={() => { setOpen(false); set({ legal: "privacy" }); }}>Privacy</button> · <button type="button" className="link" onClick={() => { setOpen(false); set({ legal: "licenses" }); }}>Licenses</button></p>
      </div>
    </Dialog>
  );
}
