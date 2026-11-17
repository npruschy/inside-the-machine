// Design tokens shared by the 2D interface (CSS custom properties in apps/web/src/style.css mirror these) and
// the 3D scene (materials and labels). Every colour has one meaning everywhere.

/** Surfaces, darkest first. */
export const SURFACE = {
  bg: "#0b0f14",
  panel: "#141a22",
  panel2: "#1b222c",
  line: "#2a3340",
  /** Matte metal and graphite of the 3D components. */
  metal: "#2b333e",
  graphite: "#1d232c",
} as const;

export const TEXT = { fg: "#e2e8f0", muted: "#94a3b8" } as const;

/**
 * Semantic colours. Never the only carrier of meaning: each has a symbol (and in 3D a shape or pattern) too.
 * Contrast on every surface is >= 5.8:1 (WCAG AA for normal text).
 */
export const SEMANTIC = {
  /** Reading or moving data (register reads, memory loads, fetch). */
  read: { color: "#38bdf8", symbol: "◂", label: "read" },
  /** Writing or changing state (register writes, stores). */
  write: { color: "#fb923c", symbol: "✎", label: "write" },
  /** The instruction or element currently selected / executing. */
  current: { color: "#facc15", symbol: "▶", label: "current" },
  /** An operation that completed correctly (results, exit 0). */
  ok: { color: "#4ade80", symbol: "✓", label: "ok" },
  /** Stack frames, calls and returns. */
  stack: { color: "#a78bfa", symbol: "⇵", label: "stack and calls" },
  /** Errors and exceptional states (traps). Heuristic warnings use it with a dashed outline and the word "warning". */
  error: { color: "#f87171", symbol: "⚠", label: "error" },
} as const;

export type Semantic = keyof typeof SEMANTIC;

/** Spacing scale in px (4 px base). */
export const SPACE = [0, 4, 8, 12, 16, 24, 32, 48] as const;

export const FONT = {
  ui: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
} as const;

/** Durations in ms; with prefers-reduced-motion every animation collapses to an instant state change. */
export const MOTION = { quick: 150, step: 900, camera: 700 } as const;
