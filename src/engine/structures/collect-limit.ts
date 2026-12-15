// An indexing output tunnel of a loop that never stops would grow until the engine runs out
// of memory. At the list limit (limits.ts) the loop fails with a plain error instead (For, While and Timed Loop).
import { RunFailure, type Call, type ExecFrame, type ExecNode } from '../exec';
import { LIMITS } from '../limits';

/** True when an indexing tunnel holding `length` values may not take one more. */
export const collectFull = (length: number): boolean => length >= LIMITS.list;

export function collectLimitError(n: ExecNode, at: Pick<ExecFrame, 'path'>, call: Call): RunFailure {
  return new RunFailure(call.prog.path, at.path, n.id, `${n.title} collected ${LIMITS.list.toLocaleString('en-US')} values in an `
    + 'indexing output tunnel, the most one list may hold. A loop that never stops is the usual cause: check its stop condition.');
}
