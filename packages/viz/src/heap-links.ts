// Derived information: which heap block a pointer value points into. It is derived (an address inside a block's
// range), not observed: the program may hold the value without using it as a pointer to that block.
import type { HeapBlock } from "@itm/trace";

export interface BlockRef { block: HeapBlock; offset: number }

/** The live block whose range contains `addr`, with the offset into it; null when none does. */
export function blockContaining(blocks: readonly HeapBlock[], addr: number): BlockRef | null {
  const a = addr >>> 0;
  for (const block of blocks) {
    if (a >= block.address && a < block.address + block.size) return { block, offset: a - block.address };
  }
  return null;
}
