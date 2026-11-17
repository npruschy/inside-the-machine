import { ErrorBoundary } from "./app/ErrorBoundary";
import type { WorkerLike } from "@itm/toolchain";
import { DEFAULT_LIMITS } from "@itm/toolchain";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { Controller } from "./app/controller";
import { loadPrefs } from "./app/prefs";
import { set, useApp } from "./app/store";
import "./ui.css";
import "./panels.css";
import "./landing.css";
import "./story.css";

const STARTER = `#include <stdio.h>

int square(int x) {
    int result = x * x;
    return result;
}

int main(void) {
    int total = 0;
    for (int i = 1; i <= 3; i++) {
        total += square(i);
    }
    printf("total = %d\\n", total);
    return 0;
}
`;

/** Optional per-browser override of the compile time limit (used by the end-to-end tests). */
function compileTimeoutMs(): number {
  if (import.meta.env.MODE !== "test") return DEFAULT_LIMITS.compileTimeoutMs;
  try {
    const v = Number(localStorage.getItem("itm.compileTimeoutMs"));
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_LIMITS.compileTimeoutMs;
  } catch {
    return DEFAULT_LIMITS.compileTimeoutMs;
  }
}

const controller = new Controller({
  compilerWorker: () => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike,
  emulationWorker: () => new Worker(new URL("./emulation-worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike,
  limits: { ...DEFAULT_LIMITS, compileTimeoutMs: compileTimeoutMs() },
  // Relative to the page (vite base "./"), so the same build works at / and under a sub-path.
  assetBase: new URL("assets/", document.baseURI).href,
});
// The compiler starts loading right away, while the saved session is being read.
void controller.start().catch(() => undefined);

set({ source: STARTER });
loadPrefs();
// Nothing is kept between visits: closing or reloading the page starts again from the intro, with the compiler
// already in the browser. Because that loses the student's work, the browser is asked to warn before leaving.
window.addEventListener("beforeunload", (e) => {
  const s = useApp.getState();
  if (s.warnOnLeave && (s.view !== null || s.source !== STARTER)) { e.preventDefault(); e.returnValue = ""; }
});
// Ask the browser not to evict the compiler (~90 MB) when the device is short of space.
void navigator.storage?.persist?.().catch(() => undefined);
createRoot(document.getElementById("root")!).render(<StrictMode><ErrorBoundary fallback={<main role="alert"><h1>Inside the Machine could not start</h1><button onClick={() => window.location.reload()}>Reload the application</button></main>}><App controller={controller} /></ErrorBoundary></StrictMode>);

// Offline use: after the first visit the app shell is served from the service worker's cache (production builds only).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register(new URL("sw.js", document.baseURI)).catch(() => { /* e.g. a private window: the app works online */ });
  });
}
