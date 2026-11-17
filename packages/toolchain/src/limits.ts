/** Resource limits protecting the student's device. */
export interface Limits {
  /** Maximum size of the C source in bytes. */
  maxSourceBytes: number;
  /** Wall-clock budget for one compilation; the compiler worker is terminated when it is exceeded. */
  compileTimeoutMs: number;
  /** Larger textual artifacts (AST, IR, pass logs) are truncated to this many characters, with a notice. */
  maxArtifactChars: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxSourceBytes: 256 * 1024,
  compileTimeoutMs: 30_000,
  maxArtifactChars: 2 * 1024 * 1024,
};

export function sourceTooLarge(source: string, limits: Limits): string | null {
  const bytes = new TextEncoder().encode(source).length;
  if (bytes <= limits.maxSourceBytes) return null;
  return `The source code takes ${(bytes / 1024).toFixed(0)} KiB and the maximum allowed is ${(limits.maxSourceBytes / 1024).toFixed(0)} KiB. ` +
    `This limit stops the compiler, which runs in your browser, from exhausting your device's memory.`;
}

/** Truncates a large artifact and appends a visible notice, so nothing is silently dropped. */
export function truncateArtifact(text: string, limits: Limits): { text: string; truncated: boolean } {
  if (text.length <= limits.maxArtifactChars) return { text, truncated: false };
  const kept = text.slice(0, limits.maxArtifactChars);
  return {
    text: `${kept}\n\n[... truncated: the full result had ${text.length.toLocaleString("en")} characters and the limit is ${limits.maxArtifactChars.toLocaleString("en")} ...]\n`,
    truncated: true,
  };
}
