# Interface design

Inside the Machine uses the same visual language in the editor, debugger, and 3D machine. A learner can follow the current instruction, identify what changed, and see where the data came from.

## Visual semantics

| Meaning | Color | Symbol | Examples |
| --- | --- | --- | --- |
| Read or transfer | Cyan `#38bdf8` | `◂` | Register read, load, or instruction fetch |
| Write or state change | Orange `#fb923c` | `✎` | Register write or changed byte |
| Current or selected | Yellow `#facc15` | `▶` | Current instruction or selected element |
| Success | Green `#4ade80` | `✓` | A successful program exit |
| Stack and calls | Violet `#a78bfa` | `⇵` | Stack frames, calls, and returns |
| Error or warning | Red `#f87171` | `⚠` | Emulator trap or memory warning |

Pair colors with text, symbols, outlines, or shapes. An emulator trap is an observed event, and a heuristic memory warning is labelled **warning**. The inspector also labels information as **observed fact**, **derived**, or **heuristic**. A register write is observed. The relationship between a pointer and a heap block is derived. An out-of-bounds warning can be approximate.

[Shared tokens](../packages/ui-kit/src/tokens.ts) define the semantic palette and symbols. The [application stylesheet](../apps/web/src/ui.css) defines the 2D surfaces, focus rings, and control states. Use monospace text for addresses, code, registers, and values. Keep memory regions and decorative surfaces subdued so the current instruction and the reads and writes stand out.

## Navigation and keyboard

- **Journey** follows the program from source to tokens, syntax tree, LLVM IR, optimization, assembly, machine code, memory, and CPU. Each stage pairs an artifact with an explanation.
- **Compiler** exposes those compilation artifacts for independent inspection.
- **Debugger** gives a 2D view of state and console output. Set a breakpoint in the editor gutter and use the timeline to revisit an earlier state.
- **Machine** shows the same execution evidence in 3D. Use the **Inspected element** selector to choose elements with the keyboard. The scene has a textual caption and the inspector describes the selected element.

In **Intermediate** or **Advanced**, choose **Instruction** or **C line** when the build has source-line information. To compare states, select **Mark this step** from the player's **More** menu, move to another step, and open **Compare two states** in the Machine inspector.

On the timeline, ▲ marks a call, ▼ a return, ◆ a syscall, and ✕ an error. Yellow marks the current step and orange marks the user's saved step.

The [keyboard shortcuts dialog](../apps/web/src/app/Shortcuts.tsx) is available from **?**. Use `Ctrl+Enter` or `Command+Enter` to compile, `F5` to run or pause, `F10` to step by C line, and `F11` to step by instruction. `Shift+F10` and `Shift+F11` step backward. In Machine, keys `1` through `6` select camera views and `C` toggles camera follow.

## Graphics and accessibility

The 3D scene uses matte materials and highlights active units and connections. The floor, lighting, bloom, and particles provide spatial context. High quality enables shadows and bloom. Low quality draws the same model with fewer graphical effects.

The app respects the browser's reduced-motion preference by presenting the final instruction state without animated playback. When WebGL 2 is unavailable or the renderer fails, the 2D debugger remains available. Dialogs retain the keyboard focus within the active dialog and return it to the previous control on dismissal. The execution timeline has a keyboard-operable range control with a spoken step value.

The [accessibility tests](../tests/e2e/a11y.spec.ts) cover selected views with automated checks and exercise keyboard-only navigation and reduced motion. [Release regressions](../tests/e2e/release.spec.ts) cover dialog focus, restoration, and horizontal overflow on a narrow viewport.
