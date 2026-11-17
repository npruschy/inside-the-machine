# RV32IM emulator

`@itm/emulator` is a single-hart RV32IM interpreter in TypeScript. It reads an ELF executable as data and applies each instruction to a virtual CPU with 32 integer registers and memory in 4 KiB pages. The browser application uses the user-mode loader. The upstream ISA tests use a separate machine-mode harness.

## Source map

| File | Responsibility |
| --- | --- |
| [memory.ts](src/memory.ts) | Paged memory and read, write, and execute permissions |
| [decode.ts](src/decode.ts) | RV32IM instruction mnemonics, formats, operands, and immediates |
| [cpu.ts](src/cpu.ts) | Instruction execution, architectural traps, and per-instruction observations |
| [alu.ts](src/alu.ts) | Multiplication, division, and remainder, including ISA-defined edge cases |
| [layout.ts](src/layout.ts) | User-mode memory layout and access-fault explanations |
| [elf.ts](src/elf.ts) | RISC-V ELF loading using the shared binary parser |
| [syscalls.ts](src/syscalls.ts) | Guest syscall dispatch for console I/O, exit, and the program break |
| [machine.ts](src/machine.ts) | CPU, memory, loading, and execution lifecycle |
| [csr.ts](src/csr.ts) | Control and status registers for the ISA test harness |

## User-mode execution

`Machine.load(elf)` loads program segments at their ELF addresses and starts the program at its entry point. The default address space is 16 MiB. Pages carry read, write, and execute permissions, and the loader rejects segments that combine write and execute permissions.

- Misaligned accesses trap under the default policy. `ebreak` produces a breakpoint trap. The interpreter treats `fence` as a no-op and accepts `fence.i` only in the ISA test harness.
- RV32IM defines arithmetic outputs for division by zero and signed overflow. For signed division, division by zero yields `-1` and the remainder is the dividend. Dividing the minimum signed 32-bit value by `-1` yields that minimum value and a remainder of zero.
- `read` (63) accepts stdin. It waits for data when the input queue is empty and returns zero at EOF. `write` (64) accepts stdout and stderr. The two calls can transfer fewer bytes than requested and return an error for a bad descriptor or a buffer the guest cannot access.
- `exit` (93) ends the run. `brk` (214) adjusts the heap within the configured user layout and returns the resulting break. Other syscalls generate an unsupported-syscall trap.
- The default instruction budget is 50 million. The [trace session](../../docs/architecture.md#time-and-replay) tracks its own estimated memory budget.

## ISA test harness

`Machine.loadForRiscvTests(elf)` loads the test binary at its own ELF addresses, outside the default student memory layout. It maps loadable segments with read, write, and execute permissions and permits the misaligned accesses exercised by the upstream fixtures.

The harness starts in machine mode with a minimal CSR file. Architectural trap delivery saves the interrupted PC and cause, then jumps to the handler in `mtvec`. The handler uses `mret` to return to the saved PC and privilege. Test programs signal an outcome through the `tohost` symbol. A value of `1` means pass, and `(subtest << 1) | 1` identifies a failed subtest.

See the [development guide](../../docs/development.md#verification) for building the reference ELFs with Clang and LLD. The [ISA test suite](test/riscv-tests.test.ts) checks that the fixtures exist and runs each test to its result or step limit.
