import { ABI_NAMES, encodingFields, hex32 } from "@itm/viz";
import type { DecodedInstr } from "@itm/trace";
import { useApp } from "../store";
import { Empty, Panel } from "./Panel";

const FORMAT_HELP: Record<string, string> = {
  R: "R type: operation between two registers",
  I: "I type: register and 12-bit immediate (also loads and indirect jumps)",
  S: "S type: store to memory",
  B: "B type: conditional branch",
  U: "U type: 20-bit immediate in the upper bits",
  J: "J type: unconditional jump (jal)",
};

const reg = (r: number | null) => (r === null ? null : `x${r} (${ABI_NAMES[r]})`);

function Operands({ d }: { d: DecodedInstr }) {
  const parts: [string, string | null][] = [["rd", reg(d.rd)], ["rs1", reg(d.rs1)], ["rs2", reg(d.rs2)], ["immediate", d.imm === null ? null : `${d.imm} (${hex32(d.imm)})`]];
  return (
    <dl className="operands">
      {parts.filter(([, v]) => v !== null).map(([k, v]) => <div key={k}><dt>{k}</dt><dd className="mono">{v}</dd></div>)}
    </dl>
  );
}

/** The instruction about to execute, as 32 bits split into the coloured fields of its format. */
export function MachineCode() {
  const view = useApp((s) => s.view);
  const program = useApp((s) => s.program);
  const next = view?.next ?? null;
  if (!view || !next) {
    return <Panel id="machine" title="Machine code"><Empty>{view ? "No more instructions: the program has finished." : "Compile a program to see its machine code."}</Empty></Panel>;
  }
  if (next.instr.format === "unknown") {
    return <Panel id="machine" title="Machine code"><Empty>No instruction can be decoded at {hex32(next.pc)}.</Empty></Panel>;
  }
  const fields = encodingFields(next.instrWord, next.instr.format);
  const text = program?.disassembly[program.byAddress.get(next.pc) ?? -1]?.text ?? next.instr.mnemonic;
  return (
    <Panel id="machine" title="Machine code">
      <p className="mono big">{hex32(next.pc)}: <strong>{text}</strong> <span className="muted">= {hex32(next.instrWord)}</span></p>
      <div className="bits" role="group" aria-label={`Instruction fields, ${FORMAT_HELP[next.instr.format]}`}>
        {fields.map((f) => (
          <div key={`${f.hi}`} className={`field f-${f.kind}`} title={`bits ${f.hi}–${f.lo} = ${f.value}`}>
            <span className="label">{f.label}</span>
            <span className="mono">{f.bits}</span>
            <span className="range">{f.hi === f.lo ? f.hi : `${f.hi}:${f.lo}`}</span>
          </div>
        ))}
      </div>
      <p className="muted">{FORMAT_HELP[next.instr.format]} · opcode {next.instr.opcode.toString(2).padStart(7, "0")}</p>
      <Operands d={next.instr} />
    </Panel>
  );
}
