// Settings > Python in main: the saved path, its round trip through settings.json, and Check.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPython } from '../io/python/python';
import { PythonSettings } from './python-settings';
import { SettingsStore } from './settings';

const store = () => new SettingsStore(join(mkdtempSync(join(tmpdir(), 'lf-pyset-')), 'settings.json'));

describe('PythonSettings', () => {
  it('saves the path in settings.json and keeps the other settings', async () => {
    const s = store();
    await s.save({ recentFiles: ['/a.lfp'], language: 'ar' });
    const py = new PythonSettings(s);
    expect(await py.get()).toBe('');
    expect(await py.set('  /opt/py/bin/python3 ')).toBe('/opt/py/bin/python3');
    expect(py.current()).toBe('/opt/py/bin/python3');
    const file = JSON.parse(readFileSync(s.file, 'utf8'));
    expect(file).toMatchObject({ recentFiles: ['/a.lfp'], language: 'ar', pythonPath: '/opt/py/bin/python3' });
    // A second app start reads it back.
    expect(await new PythonSettings(s).get()).toBe('/opt/py/bin/python3');
    // Empty goes back to finding Python automatically, and drops the key.
    expect(await py.set('')).toBe('');
    expect(JSON.parse(readFileSync(s.file, 'utf8'))).not.toHaveProperty('pythonPath');
    await expect(py.set('a\nb')).rejects.toThrow(/one line/);
  });

  it('Check names a path that is not Python', async () => {
    const py = new PythonSettings(store());
    await expect(py.check('/no/such/python3')).rejects.toThrow('Python 3 was not found at "/no/such/python3".');
  });

  it('Check finds the local Python 3 when there is one', async () => {
    const found = await findPython();
    if (!found) return;   // no python3 here: nothing to find
    const r = await new PythonSettings(store()).check();
    expect(r.automatic).toBe(true);
    expect(r.version).toMatch(/^3\./);
    expect(r.executable).toBeTruthy();
  });
});
