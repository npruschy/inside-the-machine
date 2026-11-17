import { set, useApp, type Mode } from "./store";

const PREFIX = "itm.prefs.v1";
export const MIN_CODE = 240, MAX_CODE = 720;

interface Prefs { warnOnLeave?: boolean; narrate?: boolean; codeHidden?: boolean; codeWidth?: number; introSeen?: boolean; mode?: Mode }

function key(): string {
  const scope = new URL("./", document.baseURI).pathname;
  return scope === "/" ? PREFIX : `${PREFIX}:${scope}`;
}

function read(): Prefs {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key()) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const p = value as Record<string, unknown>;
    const out: Prefs = {};
    for (const k of ["warnOnLeave", "narrate", "codeHidden", "introSeen"] as const) {
      if (typeof p[k] === "boolean") out[k] = p[k];
    }
    if (typeof p.codeWidth === "number" && Number.isFinite(p.codeWidth)) out.codeWidth = Math.min(MAX_CODE, Math.max(MIN_CODE, p.codeWidth));
    if (p.mode === "beginner" || p.mode === "intermediate" || p.mode === "advanced") out.mode = p.mode;
    return out;
  } catch { return {}; }
}

export function writePrefs(patch: Prefs): void {
  try { localStorage.setItem(key(), JSON.stringify({ ...read(), ...patch })); } catch { /* Storage is optional. */ }
}

export function loadPrefs(): void {
  const p = read();
  set({
    codeHidden: p.codeHidden === true,
    codeWidth: p.codeWidth ?? 320,
    mode: p.mode ?? useApp.getState().mode,
    narrate: p.narrate !== false,
    warnOnLeave: p.warnOnLeave !== false,
    intro: p.introSeen !== true,
  });
}
