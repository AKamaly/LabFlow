// How much room the docks take. The Errors dock folds to its tab strip while there is nothing to show.
import type { BottomTab } from '../store/mirror';

/**
 * The bottom dock folds to its tab strip while it would only say "no errors": the Errors tab, no errors, and the
 * user has not opened it out.
 */
export function bottomCollapsed(o: { tab: BottomTab; errorCount: number; expanded: boolean }): boolean {
  return !o.expanded && o.tab === 'errors' && o.errorCount === 0;
}
