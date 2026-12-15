import { describe, expect, it } from 'vitest';
import { allowPermission, allowPermissionCheck } from './permissions';

const APP = 'file:///x/out/renderer/index.html';
const appUrl = (u: string) => u.split('#')[0] === APP;
const base = { url: APP, topFrame: true, mainWindow: true };

describe('permissions', () => {
  it('allows the camera for the app page in the main window only', () => {
    expect(allowPermission({ ...base, permission: 'media', mediaTypes: ['video'] }, appUrl)).toBe(true);
    expect(allowPermission({ ...base, permission: 'media', mediaTypes: ['video', 'audio'] }, appUrl)).toBe(false);
    expect(allowPermission({ ...base, permission: 'media', mediaTypes: ['audio'] }, appUrl)).toBe(false);
    expect(allowPermission({ ...base, permission: 'media', mediaTypes: [] }, appUrl)).toBe(false);
    expect(allowPermission({ ...base, mainWindow: false, permission: 'media', mediaTypes: ['video'] }, appUrl)).toBe(false);
    expect(allowPermission({ ...base, topFrame: false, permission: 'media', mediaTypes: ['video'] }, appUrl)).toBe(false);
    expect(allowPermission({ ...base, url: 'https://evil.example/', permission: 'media', mediaTypes: ['video'] }, appUrl)).toBe(false);
  });

  it('denies everything else', () => {
    for (const p of ['geolocation', 'notifications', 'hid', 'serial', 'usb', 'clipboard-read', 'midi', 'openExternal', 'fullscreen', 'display-capture']) {
      expect(allowPermission({ ...base, permission: p }, appUrl)).toBe(false);
      expect(allowPermissionCheck({ ...base, permission: p }, appUrl)).toBe(false);
    }
    expect(allowPermissionCheck({ ...base, permission: 'media' }, appUrl)).toBe(true);
    expect(allowPermissionCheck({ ...base, mainWindow: false, permission: 'media' }, appUrl)).toBe(false);
  });
});
