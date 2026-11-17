import type { Cpu } from "./cpu";
import type { Machine } from "./machine";
import { PAGE_SIZE, PERM_R, PERM_W } from "./memory";
import { Trap } from "./traps";

export const SYS_READ = 63;
export const SYS_WRITE = 64;
export const SYS_EXIT = 93;
export const SYS_BRK = 214;

const EBADF = -9;
const EFAULT = -14;

/** What was recognised but is blocked here: the name and what it would do on a real machine. */
const KNOWN_BLOCKED: Record<number, [string, string]> = {
  17: ["getcwd", "asks the operating system for the working directory"],
  29: ["ioctl", "sends a control command to a device"],
  35: ["unlinkat", "deletes a file from the disk (like remove/unlink)"],
  48: ["faccessat", "checks whether a file exists or is accessible"],
  56: ["openat", "opens a file on the disk (like fopen/open)"],
  57: ["close", "closes a file descriptor"],
  62: ["lseek", "moves the read position of a file"],
  66: ["writev", "writes several blocks to a file descriptor"],
  79: ["newfstatat", "reads the metadata of a file"],
  80: ["fstat", "reads the metadata of an open file"],
  94: ["exit_group", "ends every thread of the process"],
  98: ["futex", "synchronizes threads"],
  113: ["clock_gettime", "reads the system clock (real time)"],
  129: ["kill", "sends a signal to another process"],
  134: ["rt_sigaction", "installs a signal handler"],
  160: ["uname", "asks for the name and version of the operating system"],
  172: ["getpid", "asks for the process identifier"],
  198: ["socket", "opens a network socket"],
  203: ["connect", "connects to another machine over the network"],
  215: ["munmap", "releases mapped memory"],
  220: ["clone", "creates a new process or thread (like fork)"],
  221: ["execve", "runs another program"],
  222: ["mmap", "maps memory or a file"],
};

export function unsupportedSyscallTrap(number: number): Trap {
  const known = KNOWN_BLOCKED[number];
  if (known) {
    return new Trap("unsupported-syscall", -1, number,
      `The program asked for ${known[0]} (system call ${number}). On a real computer this ${known[1]}; in this environment it is blocked ` +
      `(only read, write, exit and brk are allowed).`);
  }
  return new Trap("unsupported-syscall", -1, number,
    `The program asked for system call number ${number}, which is not supported in this environment ` +
    `(only read=63, write=64, exit=93 and brk=214 are allowed).`);
}

// A syscall may return a short transfer, even when the guest requests more.
const MAX_TRANSFER = 64 * 1024;

function accessible(cpu: Cpu, addr: number, n: number, permission: number): boolean {
  if (addr + n > 0x100000000) return false;
  for (let page = addr; page < addr + n; page = Math.floor(page / PAGE_SIZE + 1) * PAGE_SIZE) {
    if (!(cpu.mem.permissionAt(page) & permission)) return false;
  }
  return true;
}

export function installSyscalls(machine: Machine): void {
  machine.cpu.ecallHandler = (cpu) => {
    const regs = cpu.regs;
    const number = regs[17]!;
    machine.lastSyscall = { number, args: [10, 11, 12, 13, 14, 15].map((r) => regs[r]! >>> 0), result: null, io: null, unsupported: null };
    switch (number) {
      case SYS_READ: sysRead(machine, cpu); break;
      case SYS_WRITE: sysWrite(machine, cpu); break;
      case SYS_EXIT: machine.lastSyscall.result = null; cpu.exit(regs[10]!); break;
      case SYS_BRK: sysBrk(machine, cpu); break;
      default: {
        const trap = unsupportedSyscallTrap(number);
        const known = KNOWN_BLOCKED[number];
        machine.lastSyscall.unsupported = { name: known ? known[0] : `syscall_${number}`, wouldDo: known ? known[1] : "unknown" };
        throw trap;
      }
    }
  };
}

function sysWrite(m: Machine, cpu: Cpu): void {
  const fd = cpu.regs[10]!;
  const addr = cpu.regs[11]! >>> 0;
  const n = cpu.regs[12]! >>> 0;
  const rec = m.lastSyscall!;
  if (fd !== 1 && fd !== 2) return void (cpu.regs[10] = rec.result = EBADF);
  if (n > (m.layout?.memorySize ?? MAX_TRANSFER) || !accessible(cpu, addr, n, PERM_R)) {
    return void (cpu.regs[10] = rec.result = EFAULT);
  }
  const bytes = cpu.mem.peek(addr, Math.min(n, MAX_TRANSFER));
  m.emitOutput(fd, bytes);
  rec.io = { direction: "out", fd, bytes: Array.from(bytes) };
  cpu.regs[10] = rec.result = bytes.length;
}

function sysRead(m: Machine, cpu: Cpu): void {
  const fd = cpu.regs[10]!;
  const addr = cpu.regs[11]! >>> 0;
  const n = cpu.regs[12]! >>> 0;
  const rec = m.lastSyscall!;
  if (fd !== 0) return void (cpu.regs[10] = rec.result = EBADF);
  if (n === 0) return void (cpu.regs[10] = rec.result = 0);
  const replay = m.replayRead?.(cpu.steps - 1);
  if (replay !== undefined && replay <= 0) return void (cpu.regs[10] = rec.result = replay);
  if (m.replayRead && replay === undefined) { cpu.waitForInput(); return; }
  if (m.inputAvailable() === 0) {
    if (m.inputClosed) return void (cpu.regs[10] = rec.result = 0);
    cpu.waitForInput();
    return;
  }
  const length = replay ?? Math.min(n, m.inputAvailable(), MAX_TRANSFER);
  if (!accessible(cpu, addr, length, PERM_W)) return void (cpu.regs[10] = rec.result = EFAULT);
  const bytes = m.consumeInput(length, cpu.steps);
  const before = Array.from(cpu.mem.peek(addr, length));
  for (let i = 0; i < length; i++) cpu.mem.store8(addr + i, bytes[i]!);
  rec.io = { direction: "in", fd: 0, bytes: Array.from(bytes) };
  rec.memWrite = { addr, oldBytes: before, newBytes: Array.from(bytes) };
  cpu.regs[10] = rec.result = bytes.length;
}

function sysBrk(m: Machine, cpu: Cpu): void {
  const want = cpu.regs[10]! >>> 0;
  cpu.regs[10] = m.setBreak(want);
  m.lastSyscall!.result = cpu.regs[10]!;
}
