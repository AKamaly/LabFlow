import { describe, expect, it } from 'vitest';
import { appDataDir } from './app-data';

describe('appDataDir', () => {
  it('is Application Support on the Mac and %APPDATA%\\LabFlow on Windows', () => {
    expect(appDataDir({ platform: 'darwin', home: '/Users/a' })).toBe('/Users/a/Library/Application Support/LabFlow');
    expect(appDataDir({ platform: 'win32', home: 'C:\\Users\\a', env: { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' } })).toBe('C:\\Users\\a\\AppData\\Roaming\\LabFlow');
    expect(appDataDir({ platform: 'win32', home: 'C:\\Users\\a', env: {} })).toBe('C:\\Users\\a\\AppData\\Roaming\\LabFlow');
    expect(appDataDir({ platform: 'linux', home: '/home/a', env: {} })).toBe('/home/a/.config/LabFlow');
  });
});
