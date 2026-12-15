// Shell integration 3: where dev and e2e runs keep data that would otherwise go to the user's Application Support
// folder (bridge tokens and DB passwords). A packaged app ignores this.
import { dirname, join } from 'node:path';

/**
 * The test data folder when this is a dev or e2e run that must not touch the user's data: LABFLOW_SETTINGS_FILE or
 * LABFLOW_TEST_DONT_SAVE is set and the app is not packaged. Beside the settings file when there is one, else in tmp.
 * Null for a normal run.
 */
export function testDataDir(o: { packaged: boolean; env: Record<string, string | undefined>; tmp: string }): string | null {
  if (o.packaged) return null;
  const settings = o.env['LABFLOW_SETTINGS_FILE'];
  if (settings) return join(dirname(settings), 'labflow-test-data');
  if (o.env['LABFLOW_TEST_DONT_SAVE']) return join(o.tmp, 'labflow-test-data');
  return null;
}
