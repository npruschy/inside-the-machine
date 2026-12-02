import { useEffect, useState } from "react";
import { reducedMotion } from "./motion";

const STAGES = ["Fetch", "Decode", "Execute", "Write back"] as const;

/** The hero animation: one C statement travelling through the machine, stage by stage, forever. */
export function StagesDemo() {
  const [stage, setStage] = useState(reducedMotion() ? 3 : 0);
  useEffect(() => {
    if (reducedMotion()) return;
    const t = setInterval(() => setStage((s) => (s + 1) % 5), 1500);
    return () => clearInterval(t);
  }, []);
  const s = stage === 4 ? -1 : stage;
  return (
    <div className="pipe" aria-hidden="true">
      <div className="pipe-glow" />
      <div className={"pipe-card pipe-c" + (s === -1 ? "" : " lit")}>
        <span className="pipe-tag">C</span>
        <code><span className="kw">int</span> c = a + b;</code>
      </div>
      <svg className="pipe-link" viewBox="0 0 40 28"><path d="M20 0 V28" /><circle className={s >= 0 ? "dot go" : "dot"} cx="20" cy="0" r="3" /></svg>
      <div className={"pipe-card pipe-asm" + (s >= 1 ? " lit" : "")}>
        <span className="pipe-tag">RISC-V</span>
        <code><span className="op">add</span> a2, a0, a1</code>
        <small className="hex">0x00b50633</small>
      </div>
      <svg className="pipe-link" viewBox="0 0 40 28"><path d="M20 0 V28" /><circle className={s >= 1 ? "dot go" : "dot"} cx="20" cy="0" r="3" /></svg>
      <div className="pipe-cpu">
        {STAGES.map((n, i) => (
          <div key={n} className={"pipe-stage" + (s === i ? " on" : s > i ? " done" : "")}><b>{i + 1}</b>{n}</div>
        ))}
      </div>
      <div className="pipe-regs">
        <div className={"reg" + (s >= 1 && s < 3 ? " read" : "")}><i>a0</i><b>3</b></div>
        <div className={"reg" + (s >= 1 && s < 3 ? " read" : "")}><i>a1</i><b>5</b></div>
        <div className={"reg" + (s === 3 ? " write" : "")}><i>a2</i><b className={s >= 3 ? "v" : "v off"}>{s >= 3 ? 8 : "·"}</b></div>
      </div>
    </div>
  );
}

