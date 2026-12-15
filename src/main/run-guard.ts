// Closing or quitting while a program runs. A closed tab used to leave its run driving the bench with
// no way to abort it, and Quit killed the engine with no cleanup. Now close and quit ask first, abort the runs, and
// wait for them to finish (bounded, then the engine is killed) so the program's cleanup and safe-state paths run.
// No Electron import here, so it unit-tests with fakes.
import { t } from '../shared/i18n';
import type { RunHost } from './run-host';

export type GuardVerb = 'close' | 'quit';

export interface RunGuardDeps {
  runHost: Pick<RunHost, 'runsOf' | 'stopRuns'>;
  /** The program's name for the prompt. */
  nameOf(docId: string): string;
  /** Shows the prompt; resolves true for "Stop and Close" (or Quit). */
  ask(prompt: { message: string; detail: string; confirm: string }): Promise<boolean>;
  timeoutMs?: number;
}

/** What the prompt says for these running programs (catalog keys). */
export function stopPrompt(names: string[], verb: GuardVerb): { message: string; detail: string; confirm: string } {
  const quoted = names.map((n) => `"${n}"`).join(', ');
  const which = names.length === 1 ? t('dialog.programIsRunning', { name: quoted }) : t('dialog.programsAreRunning', { names: quoted });
  return {
    message: verb === 'close' ? t('dialog.stopRunAndClose') : t('dialog.stopRunAndQuit'),
    detail: `${which} ${verb === 'close' ? t('dialog.stopRunDetailClose') : t('dialog.stopRunDetailQuit')}`,
    confirm: verb === 'close' ? t('dialog.stopAndClose') : t('dialog.stopAndQuit'),
  };
}

/**
 * Returns a guard for close and quit: true when no listed doc is running, or when the user agreed and every run
 * ended. False when the user cancelled (nothing is aborted then).
 */
export function makeRunGuard(deps: RunGuardDeps): (docIds: string[], verb?: GuardVerb) => Promise<boolean> {
  return async (docIds, verb = 'close') => {
    const running = docIds.filter((id) => deps.runHost.runsOf(id).length > 0);
    if (!running.length) return true;
    if (!(await deps.ask(stopPrompt(running.map((id) => deps.nameOf(id)), verb)))) return false;
    await deps.runHost.stopRuns(running.flatMap((id) => deps.runHost.runsOf(id)), deps.timeoutMs);
    return true;
  };
}
