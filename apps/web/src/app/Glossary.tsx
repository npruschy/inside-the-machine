import type { ReactNode } from "react";

/** Short definitions of the words a newcomer meets on the way. They appear as hover or focus hints inside the explanations. */
const TERMS: Record<string, string> = {
  lexer: "The part of the compiler that reads characters and groups them into tokens.",
  token: "The smallest meaningful piece of source code: a keyword, a name, a number or a symbol.",
  tokens: "The smallest meaningful pieces of source code: keywords, names, numbers and symbols.",
  parser: "The part of the compiler that arranges tokens into a tree following the grammar of C.",
  AST: "Abstract syntax tree: a tree that mirrors the structure of the program.",
  IR: "Intermediate representation: a language between C and machine code that does not belong to any processor.",
  LLVM: "A compiler framework. Clang is its C front end; it can target many processors.",
  Clang: "The C compiler of the LLVM project.",
  assembly: "Machine instructions written as readable text, such as addi a0, a0, 1.",
  assembler: "Turns assembly text into machine code bytes.",
  linker: "Joins the pieces of a program and gives every function and variable its final address.",
  loader: "Copies a program from its file into memory so it can run.",
  ELF: "The file format of an executable: sections of code and data plus a table that says where they go in memory.",
  register: "A tiny, very fast storage slot inside the CPU. RISC-V has 32, named x0 to x31.",
  registers: "Tiny, very fast storage slots inside the CPU. RISC-V has 32, named x0 to x31.",
  ALU: "Arithmetic logic unit: the circuit that adds, subtracts, compares and shifts.",
  PC: "Program counter: the register that holds the address of the instruction to run.",
  pc: "Program counter: the register that holds the address of the instruction to run.",
  opcode: "The part of an instruction that says which operation it is.",
  immediate: "A constant number stored inside the instruction itself.",
  datapath: "The units of a CPU and the wires that carry data between them.",
  mux: "Multiplexer: picks one of several inputs and passes it on.",
  stack: "Memory for function calls: each call gets a frame holding its local variables.",
  heap: "Memory you request while the program runs, with malloc.",
  "RISC-V": "An open, simple instruction set designed for learning and for real chips.",
  syscall: "A request from the program to the system: read, write, exit or ask for memory.",
};

const PATTERN = new RegExp(`\\b(${Object.keys(TERMS).sort((a, b) => b.length - a.length).map((t) => t.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")).join("|")})\\b`, "g");

/** Wraps known terms in hover hints; each term is marked once per text so it does not turn into a wall of underlines. */
export function Terms({ text }: { text: string }): ReactNode {
  const seen = new Set<string>();
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(PATTERN)) {
    const word = m[0], key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text.slice(last, m.index));
    out.push(<span key={m.index} className="term" tabIndex={0} data-def={TERMS[word]}>{word}</span>);
    last = m.index! + word.length;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}
