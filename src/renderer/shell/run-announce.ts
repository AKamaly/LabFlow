// The run state a screen reader hears from the run toolbar's live region. Pure, so it is tested alone.
import type { RunStatus } from '../../engine/contracts';
import { t } from '../i18n';

export interface RunSeen { busy: boolean; paused?: boolean; last?: RunStatus | string }

/** The line to announce when the run state goes from `prev` to `cur`, or '' when nothing worth saying changed. */
export function runAnnouncement(prev: RunSeen, cur: RunSeen & { runId?: string | null }): string {
  if (cur.busy && (!prev.busy || !!prev.paused !== !!cur.paused)) return cur.paused ? t('runLive.paused') : t('runLive.running');
  if (!cur.busy && prev.busy) {
    switch (cur.last) {
      case 'error': return t('runLive.error');
      case 'aborted': return t('runLive.aborted');
      default: return t('runLive.stopped');
    }
  }
  return '';
}
