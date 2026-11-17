import { isEditing, shortcutBlocked } from "./shortcuts-target";
import { lazy, Suspense, useEffect } from "react";
import type { Controller } from "./controller";
import { Brand } from "./Brand";
import { Icon } from "./Icon";
import { PARTS } from "./three/unit-info";
import { set, useApp } from "./store";

const World3D = lazy(() => import("./three/World3D"));

/**
 * The components tour: nothing but the virtual machine and a guided look at each of its parts (the CPU units and the
 * three areas of memory). It is a place of its own: the lab, where everything else happens, is one click away.
 */
export function TourMode({ controller }: { controller: Controller }) {
  const parts = useApp((s) => s.parts);
  const ready = useApp((s) => s.view !== null && s.program !== null);
  const failed = useApp((s) => s.build !== null && !s.build.ok);
  const from = useApp((s) => s.tourFrom);
  const finished = parts === null;

  const toLab = () => set({ workspace: from ?? "story", parts: null, focusUnit: null, camera: "general" });
  /** The logo goes back to the intro page, like everywhere else. */
  const toIntro = () => set({ workspace: from ?? "story", parts: null, focusUnit: null, camera: "general", intro: true });
  const replay = () => set({ parts: 0, camera: "general" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e) || isEditing(e) || e.repeat) return;
      const t = e.target as HTMLElement | null;
      if (t && t.closest("input, textarea, select")) return;
      const st = useApp.getState();
      if (e.key === "Escape") { e.preventDefault(); toLab(); return; }
      if (st.parts === null) return;
      if (e.key === "ArrowRight") { e.preventDefault(); set(st.parts + 1 >= PARTS.length ? { parts: null, focusUnit: null, camera: "general" } : { parts: st.parts + 1 }); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); if (st.parts > 0) set({ parts: st.parts - 1 }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  void controller;

  return (
    <div className="tour-mode" data-testid="tour-mode">
      <header className="tour-top">
        <Brand onClick={toIntro}><em>Components tour</em></Brand>
        <button type="button" className="btn" onClick={toLab} data-testid="tour-exit">Enter the lab <Icon name="arrow-right" size={15} /></button>
      </header>
      <div className="tour-stage">
        {ready ? <Suspense fallback={<p className="tour-loading">Loading the virtual world…</p>}><World3D tourOnly /></Suspense>
          : <p className="tour-loading" role="status">{failed ? "The example could not be prepared." : "Preparing the virtual world…"}</p>}
        {ready && finished && (
          <div className="tour-end" role="dialog" aria-label="End of the tour">
            <h2>You have met the machine</h2>
            <p>Seven parts inside the CPU, three areas of memory. In the lab you can write C, follow the compiler, and watch every instruction run on these parts.</p>
            <p className="tour-legal">© 2026 Noah Pruschy. All rights reserved. <button type="button" className="link" onClick={() => set({ legal: "terms" })}>Terms</button> · <button type="button" className="link" onClick={() => set({ legal: "privacy" })}>Privacy</button> · <button type="button" className="link" onClick={() => set({ legal: "licenses" })}>Licenses</button></p>
            <div className="tour-end-actions">
              <button type="button" className="cta primary" onClick={toLab}>Enter the lab <Icon name="arrow-right" size={16} /></button>
              <button type="button" className="cta" onClick={replay}>Replay the tour</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
