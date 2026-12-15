// Size limits for data a program builds. A list or a text past these is almost always a runaway loop,
// and letting it grow would run the engine out of memory and lose the whole run. Past a limit the node fails with a
// plain error the user can act on (or wire to an error output) instead. The engine's heap is capped too
// (src/main/engine-process.ts), so the limits only need to catch the common runaway, not every allocation.

/** The most elements one list may hold (134,217,728, about 1 GB of numbers; the engine heap cap usually binds first). */
export const MAX_LIST_LENGTH = 134_217_728;
/** The most characters one text may hold. */
export const MAX_TEXT_LENGTH = 16_777_216;

/** The limits in force. Tests lower them to reach the limit fast; nothing else changes them. */
export const LIMITS = { list: MAX_LIST_LENGTH, text: MAX_TEXT_LENGTH };

const fmt = (n: number) => n.toLocaleString('en-US');

/** Throws when a list of `length` elements would pass the list limit. `what` names the node, for the message. */
export function checkListLength(length: number, what: string): void {
  if (length > LIMITS.list) {
    throw new Error(`${what} would make a list of ${fmt(length)} elements, more than the limit of ${fmt(LIMITS.list)}. `
      + 'A loop that adds to a list without end is the usual cause.');
  }
}

/** Throws when a text of `length` characters would pass the text limit. */
export function checkTextLength(length: number, what: string): void {
  if (length > LIMITS.text) {
    throw new Error(`${what} would make a text of ${fmt(length)} characters, more than the limit of ${fmt(LIMITS.text)}. `
      + 'A loop that adds to a text without end is the usual cause.');
  }
}

/** Element count of a value one level deep: a list counts its elements, a list of lists counts theirs too. */
export function elementCount(v: unknown): number {
  if (!Array.isArray(v)) return 1;
  let n = v.length;
  for (const x of v) if (Array.isArray(x)) n += x.length;
  return n;
}
