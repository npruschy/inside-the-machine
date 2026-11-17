import type { Unit } from "@itm/datapath-model";

/** What each datapath unit does, in one sentence (shown in the inspector and when hovering a chip). */
export const UNIT_ROLE: Record<Unit, string> = {
  pc: "Holds the address of the instruction being executed.",
  pcAdder: "Computes pc + 4: the address of the next instruction.",
  imem: "Returns the instruction stored at the address in pc.",
  pcMux: "Picks the next pc: pc + 4, a branch target or the ALU result (jalr).",
  control: "Reads the opcode and raises the signals that tell each unit what to do.",
  regfile: "The 32 registers: reads two at once and writes one at the end of the instruction.",
  immGen: "Rebuilds the constant number (immediate) encoded inside the instruction.",
  branchAdder: "Computes a branch target: pc + immediate.",
  alu: "Does the arithmetic: add, subtract, compare, shift, multiply…",
  system: "Handles system calls (ecall): read, write, exit, ask for memory.",
  branchUnit: "Decides whether a conditional branch is taken, from the ALU comparison.",
  dmem: "Reads or writes data memory at the address the ALU computed.",
  wbMux: "Chooses what is written to the destination register: ALU result, loaded data or pc + 4.",
};

/** An everyday picture for each unit, shown on the chips at the beginner level. */
export const UNIT_ANALOGY: Record<Unit, string> = {
  pc: "bookmark: where we are", pcAdder: "turns the page (+4)", imem: "the recipe (your program)", pcMux: "picks the next page",
  control: "the conductor", regfile: "notebook: 32 fast slots", immGen: "reads the constant", branchAdder: "works out the jump",
  alu: "the calculator", system: "asks the system", branchUnit: "yes or no?", dmem: "storage (RAM)", wbMux: "picks what to save",
};

/** Where a memory part sits in the scene (the card points at it; the camera uses the matching view). */
export type PartArea = "program" | "heap" | "stack";

/** The parts of the machine in the order the story of one instruction meets them: the CPU's units, then the memory. */
export interface Part { id: string; unit?: Unit; area?: PartArea; title: string; text: string }
export const PARTS: Part[] = [
  { id: "pc", unit: "pc", title: "The bookmark", text: "The program counter (PC) holds the address of the instruction to run next. Every instruction lives at an address, like numbered pages." },
  { id: "imem", unit: "imem", title: "The recipe", text: "Instruction memory holds your program, already translated into machine code. The PC says which instruction to read." },
  { id: "control", unit: "control", title: "The conductor", text: "The control unit looks at the instruction and tells every other part what to do for it." },
  { id: "regfile", unit: "regfile", title: "The notebook", text: "32 tiny, very fast slots called registers. The CPU keeps the numbers it is working on here." },
  { id: "alu", unit: "alu", title: "The calculator", text: "The ALU adds, subtracts, compares and shifts. Most of the real work of your program happens here." },
  { id: "dmem", unit: "dmem", title: "The storage door", text: "Data memory is the CPU's door to RAM. Loads read a value from memory and stores write one back." },
  { id: "wbMux", unit: "wbMux", title: "The final choice", text: "It chooses what gets saved in the destination register: the ALU result, data loaded from memory, or the next PC." },
  { id: "program", area: "program", title: "Program memory", text: "Where your program lives: the code itself, constants like text, and global variables." },
  { id: "heap", area: "heap", title: "The heap", text: "Memory you ask for while the program runs, with malloc. It grows upwards and you free it when you are done." },
  { id: "stack", area: "stack", title: "The stack", text: "Every function call gets a frame here for its local variables. It grows downwards and shrinks when the function returns." },
];
