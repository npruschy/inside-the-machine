# Inside the Machine

Write a C program, watch LLVM turn it into RISC-V machine code, and step through the result one instruction at a time. The compiler and emulator run in your browser. The application does not send your source, input, or execution trace to a server.

- **Journey** walks through the compiler stages, then follows the program into memory and the CPU.
- **Machine** animates a teaching model of the CPU with the addresses and values from your run. Its inspector can compare two recorded states. It needs WebGL 2.
- **Debugger** works without 3D. Inspect registers, memory, variables, and the console in 2D. Set a breakpoint in the editor gutter or rewind with the timeline.
- **Compiler** lets you explore real tokens, syntax trees, LLVM IR, assembly, and machine code. An optional view shows how `-O2` changes the IR; the default executable uses `-O0` so it is easier to follow.

Start the guided journey, or skip the welcome and choose **Compile**. If the program waits for standard input, type a line in the console or choose **EOF**. Select **?** for keyboard shortcuts. When 3D is unavailable, open **Debugger**.

The first visit retrieves about 85 MiB of compiler assets before HTTP compression. Offline use is available after the application and compiler finish caching on HTTPS or localhost, if browser storage is enabled and the cached data remains available. Keep a separate copy of any source you want to save: the editor does not save your program across visits.

## Development

Use Node.js 24 and pnpm 10.18.0:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm typecheck
pnpm lint
pnpm depcruise
```

- [Build, test, and release](docs/development.md) covers compiler assets, local preview, test prerequisites, and deployment.
- [Architecture](docs/architecture.md) follows a C program from the editor through compilation, execution, and replay.
- [Interface design](docs/design.md) explains the visual language, keyboard controls, and 2D and 3D views.

## Rights and third-party notices

Inside the Machine is © 2026 Noah Pruschy. See [LICENSE](LICENSE) for the rights reserved by the author and [third-party notices](apps/web/public/third-party-notices.txt) for software distributed under its own licenses. This repository does not grant an open source license for the original application.
