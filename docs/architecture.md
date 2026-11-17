# Architecture

The main browser thread owns the editor, navigation, and presentation. Two Web Workers keep compiler and emulator work off that thread.

| Layer | Responsibility |
| --- | --- |
| `packages/binary` | Validate the supported ELF32 profile and decode UTF-8. |
| `packages/toolchain` | Run Clang and LLD under WASI with a virtual filesystem. Verify RV32IM executables and expose compiler artifacts. |
| `packages/emulator` | Interpret RV32IM in a 16 MiB user address space with page permissions and a small syscall interface. |
| `packages/trace` | Store checkpoints and a compact control-flow index. Reconstruct states with the original results of completed reads. |
| `packages/debuginfo` | Parse the supported DWARF 5 forms and interpret source lines, types, and variable locations. |
| `packages/datapath-model` and `packages/viz` | Explain observed execution and prepare data for the 2D and 3D views. |
| `apps/web` | Connect the workers, cache static resources, and present the compiler and debugger. |

WASI can access the virtual resource directory, sysroot, and working directories. The compiled executable stays on the device and reaches the emulator as bytes. Guest programs can use supported console and memory syscalls and have no filesystem or network. The machine-mode harness for ISA tests has a separate entry point.

Timeline steps represent states between instructions. Replay starts at a checkpoint and uses the recorded results of completed reads so each original read boundary is preserved. The debugger regenerates a detailed window as needed. When a resource limit stops recording, the captured history remains available. Stack and heap diagnostics include heuristics; their absence does not certify a C program's memory safety.

The diagrams explain the ISA. They do not simulate clock timing, caches, or a real chip's internal design. The addresses and values come from the emulator. Unsupported DWARF locations are shown as unavailable.

The service worker caches only the application shell for its own path. The compiler worker validates sizes and SHA-256 digests and retains a previously usable pair for offline startup. The digests detect mismatched or corrupted downloads; the static host is the trust source for the manifest and the assets.
