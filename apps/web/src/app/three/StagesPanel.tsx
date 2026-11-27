// The control and status panel of the narrated walk: which instruction is on the machine, which of the five stages
// (F D E M W) it is in, and buttons to move between stages or let them play. This CPU is single-cycle: all five
// stages of one instruction happen in one clock cycle, one instruction at a time.
import type { DatapathEvent } from "@itm/datapath-model";
import { hex32 } from "@itm/viz";
import { useEffect, useRef, useState } from "react";
import type { Controller } from "../controller";
import { Icon } from "../Icon";
import { useApp } from "../store";
import { LEAD_MS, STAGE_LABEL, STAGE_MS } from "./walk";

const STAGES = [["fetch", "F"], ["decode", "D"], ["execute", "E"], ["memory", "M"], ["writeback", "W"]] as const;
const HELP: Record<string, string> = {
  fetch: "Fetch: read the instruction from memory at the address in the PC.",
  decode: "Decode: the control unit reads the opcode; the register file and the immediate generator prepare the operands.",
  execute: "Execute: the ALU computes the result, an address or the branch condition.",
  memory: "Memory: loads and stores access data memory. Other instructions skip this stage.",
  writeback: "Write back: the result goes to the destination register and the PC moves on.",
};

export function StagesPanel({ controller, walkEvents }: { controller: Controller; walkEvents: DatapathEvent[] }) {
  const view = useApp((s) => s.view);
  const program = useApp((s) => s.program);
  const walk = useApp((s) => s.walk);
  const speed = useApp((s) => s.speed);
  const busy = useApp((s) => s.busy);
  const [open, setOpen] = useState(true);
  const auto = useApp((s) => s.autoplay);
  const setAuto = (v: boolean) => useApp.setState({ autoplay: v });
  const step = view?.step ?? 0;
  const walking = walk !== null && view?.previous != null && walk.step === step;

  // Auto-play: moves on by itself, after the time the student needs to watch the stage and read its card. Moving on
  // the timeline restarts the wait from the new position (a short one), and changing the speed does not jump ahead.
  const wasAuto = useRef(false);
  useEffect(() => {
    if (!auto) { wasAuto.current = false; return; }
    let alive = true;
    const startedNow = !wasAuto.current;
    wasAuto.current = true;
    void (async () => {
      let first = startedNow;
      let waitedSince = Date.now();
      while (alive) {
        if (!first) {
          const need = (STAGE_MS[speed] ?? 3400) + LEAD_MS + 800;
          // After a jump on the timeline, carry on soon from the new position.
          while (alive) {
            const st = useApp.getState();
            const seeked = st.lastSeekAt > waitedSince;
            if (Date.now() - Math.max(waitedSince, st.lastSeekAt) >= (seeked ? 1400 : need)) break;
            await new Promise((r) => setTimeout(r, 100));
          }
        }
        first = false;
        if (!alive) break;
        const st0 = useApp.getState();
        if (st0.waitingInput || st0.view?.trap || st0.tour !== null || st0.parts !== null) { setAuto(false); break; }
        await controller.forwardStep(true);
        waitedSince = Date.now();
        const st = useApp.getState();
        if (!st.autoplay) break;
        if (st.view && st.view.finished && st.view.step >= st.view.frontier && !st.walk) { setAuto(false); break; }
      }
    })();
    return () => { alive = false; };
  }, [auto, speed, controller]);

  if (!view || !program) return null;
  const rec = walking ? view.previous! : null;
  const text = (pc: number) => program.disassembly[program.byAddress.get(pc) ?? -1]?.text ?? "…";
  const shownPc = rec ? rec.pc : view.state.pc;
  const current = walking ? walkEvents[walk!.index]?.stage : null;

  return (
    <section className={"stages-panel" + (open ? "" : " shut")} aria-label="Instruction stages" data-testid="stages-panel">
      <header>
        <span className="pp-title" title="This CPU is single-cycle: all five stages of an instruction happen in one clock cycle">Stages</span>
        <p className="pp-instr mono" data-testid="stage-instr">
          <span className="pp-tag">{walking ? "running" : "next"}</span>
          <span className="addr">{hex32(shownPc)}</span><b>{text(shownPc)}</b>
        </p>
        <button type="button" className="pp-fold" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? "Collapse the stages panel" : "Expand the stages panel"}>
          <Icon name="chevron" size={14} />
        </button>
      </header>
      {open && (
        <div className="pp-body">
          <div className="pp-row">
            <div className="pp-stages" role="group" aria-label="Instruction stages">
              {STAGES.map(([st, letter]) => {
                const first = walkEvents.findIndex((e) => e.stage === st);
                const on = current === st;
                const passed = walking && first >= 0 && first < walk!.index && !on;
                return (
                  <button key={st} type="button" className={on ? "on" : passed ? "done" : ""} disabled={!walking || first < 0} title={HELP[st]} aria-current={on ? "step" : undefined}
                    onClick={() => useApp.setState({ walk: { step: walk!.step, index: first } })}>
                    <b>{letter}</b><span>{STAGE_LABEL[st]}</span>
                  </button>
                );
              })}
            </div>
            <div className="pp-controls">
              <button type="button" className="btn icon-btn" disabled={busy || auto} onClick={() => void controller.backStep()} title="Previous stage (←)"><Icon name="back" size={15} /></button>
              <button type="button" className={"btn" + (auto ? " on" : "")} aria-pressed={auto} onClick={() => setAuto(!auto)} title="Let the stages play by themselves">
                <Icon name={auto ? "pause" : "play"} size={14} /><span className="pp-label">{auto ? "Pause" : "Auto"}</span>
              </button>
              <button type="button" className="btn primary" disabled={busy || auto} onClick={() => void controller.forwardStep()} title="Next stage (→)">
                <span className="pp-label">{walking && walk!.index < walkEvents.length - 1 ? "Next stage" : "Next instruction"}</span><Icon name="forward" size={14} />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
