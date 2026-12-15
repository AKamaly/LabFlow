// Copy Diagnostics and Report a Bug carry only what they say they carry.
import { describe, expect, it } from 'vitest';
import { bugReportUrl, diagnosticsText, ISSUES_NEW_URL, type SystemInfo } from './diagnostics';

const info: SystemInfo = { appVersion: '0.1.0', packaged: true, electron: '44.5.1', chrome: '140.0.1', node: '24.1.0',
  platform: 'darwin', osVersion: '15.5', arch: 'arm64' };

describe('bugReportUrl', () => {
  it('opens the fixed new-issue page with a title and a body of version, OS and architecture only', () => {
    const url = new URL(bugReportUrl(info));
    expect(`${url.origin}${url.pathname}`).toBe(ISSUES_NEW_URL);
    expect(ISSUES_NEW_URL).toBe('https://github.com/AKamaly/LabFlow/issues/new');
    expect([...url.searchParams.keys()]).toEqual(['title', 'body']);
    expect(url.searchParams.get('title')).toBe('Bug: LabFlow 0.1.0 on macOS 15.5');
    const body = url.searchParams.get('body')!;
    expect(body).toContain('**LabFlow version:** 0.1.0');
    expect(body).toContain('**OS:** macOS 15.5');
    expect(body).toContain('**Architecture:** arm64');
    expect(body).toMatch(/Paste them here/);
    expect(body).not.toMatch(/log/i);
  });

  it('cannot be steered by odd version strings', () => {
    const url = new URL(bugReportUrl({ ...info, appVersion: '1.0"&x=<script>', osVersion: '15/../../evil?y=1' }));
    expect(`${url.origin}${url.pathname}`).toBe(ISSUES_NEW_URL);
    expect([...url.searchParams.keys()]).toEqual(['title', 'body']);
    expect(url.searchParams.get('title')).not.toMatch(/[<>"&?/]/);
  });
});

describe('diagnosticsText', () => {
  it('lists the versions, the system and the log tail it is given', () => {
    const text = diagnosticsText({ ...info, packaged: false }, ['2026-12-14T10:00:00.000Z info  [main] started'], new Date('2026-12-14T10:01:00Z'));
    expect(text).toBe([
      'LabFlow diagnostics',
      'Created: 2026-12-14T10:01:00.000Z',
      'LabFlow: 0.1.0 (development build)',
      'Electron: 44.5.1, Chromium: 140.0.1, Node: 24.1.0',
      'OS: macOS 15.5',
      'Architecture: arm64',
      '',
      'Recent log (last 1 lines):',
      '2026-12-14T10:00:00.000Z info  [main] started',
      '',
    ].join('\n'));
    expect(diagnosticsText(info, [])).toContain('(the log is empty)');
  });
});
