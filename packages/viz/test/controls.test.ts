import { describe, expect, it } from "vitest";
import { blockContaining, controlAvailability, emulatorStatus, type ControlState } from "../src/index";

const base: ControlState = { step: 10, frontier: 100, finished: false, busy: false, running: false, waitingInput: false, hasLines: true, breakpoints: 0, mark: null };

describe("control availability", () => {
  it("enables only operations that can do something", () => {
    expect(controlAvailability(base)).toMatchObject({ run: true, stepInstr: true, backInstr: true, backLine: true, backToPoint: false, reset: true, pause: false });
    expect(controlAvailability({ ...base, step: 0 })).toMatchObject({ backInstr: false, backLine: false, reset: false, stepInstr: true });
    const end = { ...base, step: 100, finished: true };
    expect(controlAvailability(end)).toMatchObject({ run: false, stepInstr: false, stepLine: false, stepOver: false, backInstr: true });
    expect(controlAvailability({ ...base, step: 100 })).toMatchObject({ stepInstr: true }); // not finished: more can be recorded
  });

  it("while running only Pause works, and while busy nothing moves", () => {
    const running = controlAvailability({ ...base, running: true });
    expect(running).toMatchObject({ pause: true, run: false, stepInstr: false, backInstr: false, reset: false });
    expect(controlAvailability({ ...base, busy: true })).toMatchObject({ run: false, backInstr: false, seek: false });
  });

  it("line controls need debug information; going back to a point needs a breakpoint or an earlier mark", () => {
    expect(controlAvailability({ ...base, hasLines: false })).toMatchObject({ stepLine: false, stepOver: false, backLine: false, stepInstr: true });
    expect(controlAvailability({ ...base, breakpoints: 2 }).backToPoint).toBe(true);
    expect(controlAvailability({ ...base, mark: 4 }).backToPoint).toBe(true);
    expect(controlAvailability({ ...base, mark: 40 }).backToPoint).toBe(false);
  });

  it("the emulator status says why it is stopped", () => {
    const s = { ...base, trapped: false, stepLimit: false };
    expect(emulatorStatus(s)).toBe("idle");
    expect(emulatorStatus({ ...s, running: true })).toBe("running");
    expect(emulatorStatus({ ...s, waitingInput: true })).toBe("waiting-input");
    expect(emulatorStatus({ ...s, step: 100, finished: true })).toBe("finished");
    expect(emulatorStatus({ ...s, step: 100, finished: true, trapped: true })).toBe("trapped");
    expect(emulatorStatus({ ...s, step: 100, finished: true, stepLimit: true })).toBe("step-limit");
  });
});

describe("pointer to heap block", () => {
  const blocks = [
    { id: 1, address: 0x15000, size: 16, allocFn: "malloc", allocStep: 1, freeStep: null, freeFn: null },
    { id: 2, address: 0x15020, size: 8, allocFn: "malloc", allocStep: 2, freeStep: null, freeFn: null },
  ] as const;
  it("finds the block and the offset, and nothing outside any block", () => {
    expect(blockContaining(blocks as never, 0x1500c)).toMatchObject({ block: { id: 1 }, offset: 12 });
    expect(blockContaining(blocks as never, 0x15020)).toMatchObject({ block: { id: 2 }, offset: 0 });
    expect(blockContaining(blocks as never, 0x15010)).toBeNull(); // one past the end of block 1
    expect(blockContaining(blocks as never, 0x14fff)).toBeNull();
  });
});

import type { StepRecord } from "@itm/trace";
import { valueChanges } from "../src/index";

describe("value changes", () => {
  const r = { step: 3, pc: 0x10010, instrWord: 0, instr: {}, regReads: [], regWrites: [{ reg: 10, old: 5, new: 8 }], memReads: [],
    memWrites: [{ addr: 0xffff00, size: 4, oldBytes: [0, 0, 0, 0], newBytes: [8, 0, 0, 0] }], nextPc: 0x10014 } as unknown as StepRecord;
  it("shows before → after going forward and the restoration going back", () => {
    expect(valueChanges(r, "forward")).toEqual(["✎ a0: 5 → 8", "✎ 0x00ffff00: 00 00 00 00 → 08 00 00 00"]);
    expect(valueChanges(r, "backward")).toEqual(["◂ a0 goes back to 5 (was 8)", "◂ 0x00ffff00 goes back to 00 00 00 00 (was 08 00 00 00)", "◂ pc goes back to 0x00010010"]);
  });
});
