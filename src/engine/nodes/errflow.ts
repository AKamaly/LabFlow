// Shared error-flow helpers for nodes with errIn and errOut ports.
//
// The error-port convention (enforced by the scheduler):
// - An input with id `errIn` and type error marks a node that does not run while an error comes in. The
//   scheduler skips it: errOut copies errIn, an output with the same id and type as an input (a session,
//   a report or file reference) passes that input through, and every other output is its type default.
// - A node that must act on an incoming error (err.clear, err.text, err.merge, instr.close) names its error
//   input something else (`in`, `in0`.., `errorIn`), so it always runs.
import type { ErrorValue } from '../../shared/types/datatype';
import type { PortDef } from '../registry';

export const noErr = (): ErrorValue => ({ status: false, code: 0, source: '' });
export const mkErr = (code: number, source: string): ErrorValue => ({ status: true, code, source });
export const ERR_IN: PortDef = { id: 'errIn', label: 'error in', type: { k: 'error' }, optional: true, default: noErr() };
export const ERR_OUT: PortDef = { id: 'errOut', label: 'error out', type: { k: 'error' } };

/** Abort must end the run, so it is never turned into an error value. */
export function isAbort(e: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (e instanceof Error && e.name === 'AbortError');
}

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Runs `body` unless errIn is set. An incoming error passes straight through (with `passthrough` outputs);
 * a thrown failure becomes errOut with the given code and `fallback` outputs. Abort is rethrown.
 */
export async function guarded(
  inputs: Record<string, unknown>, signal: AbortSignal, code: number, passthrough: Record<string, unknown>,
  body: () => Promise<Record<string, unknown>> | Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const incoming = inputs.errIn as ErrorValue | undefined;
  if (incoming?.status) return { ...passthrough, errOut: incoming };
  try {
    return { errOut: noErr(), ...(await body()) };
  } catch (e) {
    if (isAbort(e, signal)) throw e;
    const err = e instanceof NodeError ? mkErr(e.code, e.source) : mkErr(code, messageOf(e));
    return { ...passthrough, errOut: err };
  }
}

/** A failure with its own error code and source text. */
export class NodeError extends Error {
  constructor(public code: number, public source: string) {
    super(source);
  }
}
