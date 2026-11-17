import { Icon, type IconName } from "./Icon";

/** What the student needs to know about the machine they are looking at: its model, what is real and what is not. */
export const CPU_FACTS: { label: string; value: string; hint: string }[] = [
  { label: "Instruction set", value: "RV32IM", hint: "RISC-V, 32-bit integers, plus multiply and divide" },
  { label: "Registers", value: "32 × 32-bit", hint: "x0 to x31; x0 always reads as 0" },
  { label: "Memory", value: "16 MiB", hint: "Flat, byte-addressable, little-endian" },
  { label: "Timing model", value: "Single cycle", hint: "One instruction per cycle, like the textbook datapath" },
];

export const REAL: string[] = [
  "The compiler: real Clang and LLVM, running in your browser",
  "Every instruction, register value, address and memory byte",
  "Faults: null dereferences, bad addresses and illegal instructions stop the program",
  "Reversing time, rebuilt from a recording (nothing runs backwards)",
];

export const SIMPLIFIED: string[] = [
  "The datapath is a teaching model (Patterson and Hennessy style), not a real chip",
  "No pipeline, caches, branch prediction or out-of-order execution",
  "No floating-point hardware: the compiler uses software routines",
  "Only four system calls: read, write, exit and brk (no files, no network)",
];

/** The datasheet of the CPU, in the landing page and in the machine view. */
export function CpuDatasheet({ compact = false }: { compact?: boolean }) {
  return (
    <div className={"datasheet" + (compact ? " compact" : "")}>
      <div className="ds-title"><Icon name="cpu" size={22} /><div><b>RV32IM teaching CPU</b><span>A single-cycle RISC-V processor</span></div></div>
      <dl className="ds-facts">
        {CPU_FACTS.map((f) => <div key={f.label} title={f.hint}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
      </dl>
      <div className="ds-cols">
        <section><h3><Icon name="check" size={13} />Real</h3><ul>{REAL.map((t) => <li key={t}>{t}</li>)}</ul></section>
        <section><h3><Icon name="info" size={13} />Simplified or missing</h3><ul>{SIMPLIFIED.map((t) => <li key={t}>{t}</li>)}</ul></section>
      </div>
    </div>
  );
}

const CAPABILITIES: { icon: IconName; title: string; text: string }[] = [
  { icon: "code", title: "Real C, real compiler", text: "Write any small C program. It is compiled by Clang and LLVM in your browser." },
  { icon: "route", title: "Every compiler stage", text: "Tokens, syntax tree, LLVM IR, optimizations, assembly and machine code, all linked to your source." },
  { icon: "cpu", title: "A CPU you can watch", text: "Follow each instruction through fetch, decode, execute, memory and write back." },
  { icon: "restart", title: "Time travel", text: "Step back, jump anywhere on the timeline, compare two moments." },
  { icon: "layers", title: "Memory made visible", text: "See the stack frames, the heap blocks, the addresses variables point to and the zones nobody may touch." },
  { icon: "bug", title: "Bugs explained", text: "Null dereferences, bad addresses and heap mistakes stop or warn, with a reason in plain words." },
];

export function Capabilities() {
  return (
    <ul className="capabilities">
      {CAPABILITIES.map((c) => (
        <li key={c.title}><span className="cap-icon"><Icon name={c.icon} size={20} /></span><b>{c.title}</b><p>{c.text}</p></li>
      ))}
    </ul>
  );
}
