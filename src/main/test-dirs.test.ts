import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { testDataDir } from './test-dirs';

describe('test data folder for dev and e2e (shell integration 3)', () => {
  it('is used only for unpackaged runs with a test settings file or Don\'t Save', () => {
    expect(testDataDir({ packaged: false, env: { LABFLOW_SETTINGS_FILE: '/r/test-results/s.json' }, tmp: '/tmp' })).toBe(path.join('/r/test-results', 'labflow-test-data'));
    expect(testDataDir({ packaged: false, env: { LABFLOW_TEST_DONT_SAVE: '1' }, tmp: '/tmp' })).toBe(path.join('/tmp', 'labflow-test-data'));
    expect(testDataDir({ packaged: false, env: {}, tmp: '/tmp' })).toBeNull();
    expect(testDataDir({ packaged: true, env: { LABFLOW_SETTINGS_FILE: '/x/s.json', LABFLOW_TEST_DONT_SAVE: '1' }, tmp: '/tmp' })).toBeNull();
  });
});
