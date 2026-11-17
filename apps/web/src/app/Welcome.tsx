import { Dialog } from "./Dialog";
import { useEffect, useRef } from "react";
import type { Controller } from "./controller";
import { DEMO, EXAMPLES } from "./examples";
import { Brand } from "./Brand";
import { LegalFooter } from "./Legal";
import { Capabilities, CpuDatasheet } from "./CpuInfo";
import { StagesDemo } from "./StagesDemo";
import { set, useApp } from "./store";
import { writePrefs } from "./prefs";

/** Adds `in` to the element once it scrolls into view, so sections can animate in. */
function useReveal<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!active || !el) return;
    el.classList.remove("in");
    if (typeof IntersectionObserver !== "function") { el.classList.add("in"); return; }
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
    }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [active]);
  return ref;
}

function StepArt({ n }: { n: 1 | 2 | 3 | 4 }) {
  if (n === 1) return (
    <div className="art art-type" aria-hidden="true"><code><span className="kw">int</span> c = a + b;<i className="caret" /></code></div>
  );
  if (n === 2) return (
    <div className="art art-asm" aria-hidden="true"><code>lw  a0, 0(sp)</code><code>lw  a1, 4(sp)</code><code className="hl">add a2, a0, a1</code></div>
  );
  if (n === 3) return (
    <div className="art art-flow" aria-hidden="true">{["PC", "ALU", "Mem", "Regs"].map((u, i) => <span key={u} className={"unit u" + i}>{u}</span>)}</div>
  );
  return (
    <div className="art art-time" aria-hidden="true"><div className="art-rail"><i className="knob" /></div><div className="ticks">{Array.from({ length: 14 }, (_, i) => <b key={i} />)}</div></div>
  );
}

const STEPS = [
  { n: 1 as const, title: "You write C", text: "An ordinary program, in the editor." },
  { n: 2 as const, title: "It becomes RISC-V", text: "A real LLVM compiler, right in your browser, translates it into instructions." },
  { n: 3 as const, title: "The CPU runs it", text: "Every instruction moves data between units. You watch it in 3D." },
  { n: 4 as const, title: "You travel in time", text: "Step forward, step back, jump to any moment." },
];

/** First-visit landing: a short animated story, then straight into the journey. Skippable; every example is compiled for real. */
export function Welcome({ controller }: { controller: Controller }) {
  const open = useApp((s) => s.intro);
  const ready = useApp((s) => s.compiler.phase === "ready");
  const box = useRef<HTMLDialogElement>(null);
  const root = box;
  const stepsRef = useReveal<HTMLElement>(open);
  const exRef = useReveal<HTMLElement>(open);
  const capRef = useReveal<HTMLElement>(open);
  const cpuRef = useReveal<HTMLElement>(open);
  if (!open) return null;

  const close = () => { writePrefs({ introSeen: true }); set({ intro: false }); };
  const run = (source: string, opts: { mode?: "beginner" | "intermediate" | "advanced"; story?: boolean }) => {
    close();
    void controller.openExample(source, opts);
  };
  return (
    <Dialog className="landing" aria-labelledby="welcome-title" ref={box} dismiss={close}>
      <div className="landing-bg" aria-hidden="true"><i /><i /><i /></div>
      <nav className="landing-nav">
        <Brand onClick={() => root.current?.scrollTo({ top: 0, behavior: "smooth" })} title="Back to the top" />
        <button type="button" className="link" onClick={close}>Skip to the editor →</button>
      </nav>

      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">C → RISC-V → CPU, all in your browser</p>
          <h1 id="welcome-title">Watch your code <span className="grad-text">come alive</span> inside the CPU</h1>
          <p className="hero-lead">Write C, compile it with LLVM and follow every instruction through a RISC-V processor in 3D. Rewind included.</p>
          <div className="hero-cta">
            <button type="button" className="cta primary" disabled={!ready} onClick={() => run(DEMO.source, { mode: "beginner", story: true })}>
              {ready ? "Start the guided journey" : "Loading the compiler…"}
            </button>
            <button type="button" className="cta" onClick={close}>Write my own code</button>
          </div>
          <p className="hero-fine">Your code never leaves this device. Works offline.</p>
        </div>
        <StagesDemo />
      </header>

      <section className="steps reveal" ref={stepsRef} aria-label="How it works">
        {STEPS.map((st, i) => (
          <article key={st.n} className="step" data-i={i}>
            <StepArt n={st.n} />
            <h2><b>{st.n}</b> {st.title}</h2>
            <p>{st.text}</p>
          </article>
        ))}
      </section>

      <section className="capab reveal" ref={capRef} aria-label="What you can do">
        <h2 className="section-title">What you can do here</h2>
        <Capabilities />
      </section>

      <section className="cpu-section reveal" ref={cpuRef} aria-label="The CPU">
        <div className="meet-cpu">
          <button type="button" className="cta primary meet-cta" disabled={!ready} onClick={() => { close(); void controller.startTour(DEMO.source); }}>
            {ready ? "Meet the CPU" : "Loading the compiler…"}
          </button>
        </div>
        <h3 className="section-sub">Which CPU is this?</h3>
        <p className="section-lead">A small, honest model of a real processor family. It runs real RISC-V code; what it draws around it is a diagram to learn from.</p>
        <CpuDatasheet />
      </section>

      <section className="examples reveal" ref={exRef} aria-label="Examples">
        <h2 className="section-title">Start with an example</h2>
        <ul>
          {EXAMPLES.map((ex) => (
            <li key={ex.id}>
              <button type="button" disabled={!ready} onClick={() => run(ex.source, { mode: "intermediate", story: true })}>
                <strong>{ex.title}</strong><span>{ex.blurb}</span><em aria-hidden="true">Open →</em>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <LegalFooter />
    </Dialog>
  );
}
