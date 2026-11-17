# Architecture

The main browser thread owns the editor, navigation, and presentation. A compiler worker owns the LLVM module and sysroot. An emulation worker owns the current virtual machine and its execution history. The page sends messages between the two workers.

## Package boundaries

| Layer | Responsibility |
| --- | --- |
| `packages/binary` | Validate the supported ELF32 profile and decode UTF-8. |
| `packages/toolchain` | Run Clang and LLD under WASI with a virtual filesystem. Verify RV32IM executables and expose compiler artifacts. |
| `packages/emulator` | Interpret RV32IM in a 16 MiB user address space with page permissions and a small syscall interface. |
| `packages/trace` | Store checkpoints and a compact control-flow index. Reconstruct states with the original results of completed reads. |
| `packages/debuginfo` | Parse the supported DWARF 5 forms and interpret source lines, types, and variable locations. |
| `packages/datapath-model` and `packages/viz` | Explain observed execution and prepare data for the 2D and 3D views. |
| `packages/ui-kit` | Define shared visual semantics, typography, spacing, and motion tokens. |
| `apps/web` | Connect the workers, cache static resources, and present the compiler and debugger. |

The application composes the packages and owns the browser API calls. [Dependency Cruiser](../.dependency-cruiser.cjs) enforces the package boundaries. Unit and integration tests can exercise the compiler, emulator, and trace from Node.

## From C source to the debugger

1. **Build.** The [compiler worker](../apps/web/src/worker.ts) receives a snapshot of the editor. Clang compiles it for RV32IM with the ILP32 ABI. LLD links the object with the startup code, picolibc, and compiler runtime. The toolchain verifies the resulting ELF before handing it back. The default build uses `-O0 -g` to make source-level stepping easier to follow.
2. **Collect evidence.** The [bundle builder](../apps/web/src/bundle.ts) collects the available compiler artifacts, diagnostics, debug information, and memory layout in a versioned `ElfBundle`. The optional pass-by-pass optimization view runs a separate `-O2` analysis. The debugger keeps using the original executable when this analysis is requested. If the editor changes while compiling, the page marks the result as out of date.
3. **Load and run.** The page sends the ELF bytes and debug information to the [emulation worker](../apps/web/src/emulation-worker.ts). Its [service](../apps/web/src/emulation-service.ts) loads a fresh session and exposes operations such as advance, seek, read memory, inspect variables, and compare steps. The controller advances long runs in chunks so it can pause between requests.
4. **Present.** The worker returns state and instruction records around the selected step. DWARF supplies source lines and supported variable locations. The datapath model uses the executed instruction and recorded effects to explain which units and signals are involved. The 2D and 3D views use the same execution evidence. Addresses and values come from the emulator. The diagrams teach the instruction set, while clock timing and hardware caches are outside the model.

## Guest execution

The [RV32IM interpreter](../packages/emulator/README.md) models one hart. The default user-mode layout has a 16 MiB address space with 4 KiB pages, an unmapped null page, executable code, a heap, and a stack separated from the heap by a guard region. Segments writable and executable at the same time are rejected. The guest can call `read`, `write`, `exit`, and `brk` through the emulated syscall interface. Filesystem and network operations are outside that interface. The upstream ISA tests enter a separate machine-mode harness.

The compiler runs in WebAssembly with WASI and a virtual filesystem. Clang's resource headers, the sysroot, and working directories are mounted within that filesystem. The default toolchain limits cover source size and compilation time. LLVM output capture and virtual file writes have their own bounds. See [the toolchain limits](../packages/toolchain/src/limits.ts) and [the WASI runner](../packages/toolchain/src/llvm-runner.ts) for the current values.

## Time and replay

A timeline position is the state **between instructions**. At step `n`, instruction `n - 1` has run and instruction `n` is next if it has been recorded. The frontier is the end of recorded execution. Seeking within that range restores a checkpoint and re-executes instructions. Running beyond it extends the recording.

The [trace session](../packages/trace/src/session.ts) combines checkpoints, a compact control-flow index, event logs, and a regenerated window of detailed instruction records. When a program waits for standard input, the console can supply a line or signal EOF. Replay uses the original result of each completed read, including short reads and EOF. The bytes supplied later therefore reach the same reads as in the original execution.

The default 256 MiB trace budget is an estimate for the machine and its recording. Under pressure, the session can thin checkpoints or stop recording while keeping the captured history available. A trap records an execution failure. Stack and heap interpretations can be derived from observed instructions and debug data, and memory warnings use heuristics that can miss bugs or report false positives. Unsupported DWARF locations appear as unavailable.

## Browser storage and network

| Data | Location | Lifetime |
| --- | --- | --- |
| Editor source, executable, console input and output, and trace | Page and worker memory | Current page or execution session |
| Interface preferences | `localStorage` scoped by deployment path | Until site data is cleared |
| Application shell and static chunks | Service worker Cache Storage scoped by deployment path | Until a new shell activates or the browser removes it |
| Compiler manifest, LLVM module bytes, and sysroot | Cache Storage managed by the compiler worker | Until replaced or removed from browser storage |

The application retrieves its own static files and the compiler assets from the same origin. Compiling and stepping are local operations. The [compiler asset loader](../apps/web/src/compiler-assets.ts) validates sizes and SHA-256 digests and keeps a previously usable pair available for offline startup. The static host is the trust source for the manifest and assets. Offline use requires a completed cache fill and browser storage.

The built page ships with a [content security policy](../apps/web/index.html) that limits scripts and connections to the application's origin and grants the browser permission to compile WebAssembly. Hosting and rollover checks are in the [release guide](development.md#releases).
