// Windows and Linux keep the system frame, so close and minimise are never hidden and nothing covers
// LabFlow's title bar (the TestFlow Agent button, Sign in and Sign up).
import { describe, expect, it } from 'vitest';
import { titlebarCss, windowChrome } from './window-chrome';

describe('window chrome per platform', () => {
  it('macOS hides the title bar behind inset traffic lights; Windows and Linux keep the system frame', () => {
    expect(windowChrome('darwin')).toEqual({ titleBarStyle: 'hiddenInset' });
    for (const p of ['win32', 'linux'] as const) {
      const c = windowChrome(p);
      expect(c).toEqual({});
      expect(c).not.toHaveProperty('titleBarStyle');
      expect(c).not.toHaveProperty('frame');
    }
  });

  it('closes the traffic-light gap only where there are no traffic lights', () => {
    expect(titlebarCss('darwin')).toBeNull();
    expect(titlebarCss('win32')).toContain('padding-left: 8px');
    expect(titlebarCss('win32')).toContain('-webkit-app-region: no-drag');
    // More specific than shell.css's `.lf-titlebar`, so it wins whatever order the stylesheets land in.
    expect(titlebarCss('linux')!.startsWith(':root .lf-titlebar {')).toBe(true);
  });
});
