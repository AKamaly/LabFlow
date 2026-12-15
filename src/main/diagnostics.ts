// Help > Copy Diagnostics and Help > Report a Bug. Pure text and URL builders, no Electron import.
// What leaves the machine: the app version, the Electron, Chromium and Node versions, the OS and CPU architecture,
// and (Copy Diagnostics only) the redacted end of the log. Never file contents, settings, tokens or emails. The bug
// URL carries only version, OS and architecture: the log goes through the clipboard, never into a URL.

/** The only page Report a Bug opens. A fixed base: nothing the renderer sends can change it. */
export const ISSUES_NEW_URL = 'https://github.com/AKamaly/LabFlow/issues/new';

export interface SystemInfo {
  appVersion: string;
  packaged: boolean;
  electron: string;
  chrome: string;
  node: string;
  /** process.platform */
  platform: string;
  /** The OS version (process.getSystemVersion in Electron), for example 15.5 on macOS. */
  osVersion: string;
  arch: string;
}

const OS_NAMES: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' };
const clean = (s: string) => String(s).replace(/[^\w .+-]/g, '').slice(0, 40);

export function osLabel(info: Pick<SystemInfo, 'platform' | 'osVersion'>): string {
  return `${OS_NAMES[info.platform] ?? clean(info.platform)} ${clean(info.osVersion)}`.trim();
}

/** The text Copy Diagnostics puts on the clipboard. `logTail` is already redacted (log.ts tail). */
export function diagnosticsText(info: SystemInfo, logTail: string[], now = new Date()): string {
  return [
    'LabFlow diagnostics',
    `Created: ${now.toISOString()}`,
    `LabFlow: ${clean(info.appVersion)}${info.packaged ? '' : ' (development build)'}`,
    `Electron: ${clean(info.electron)}, Chromium: ${clean(info.chrome)}, Node: ${clean(info.node)}`,
    `OS: ${osLabel(info)}`,
    `Architecture: ${clean(info.arch)}`,
    '',
    `Recent log (last ${logTail.length} lines):`,
    ...(logTail.length ? logTail : ['(the log is empty)']),
    '',
  ].join('\n');
}

/** The new-issue page with a title and a body holding only the version, OS and architecture. */
export function bugReportUrl(info: Pick<SystemInfo, 'appVersion' | 'platform' | 'osVersion' | 'arch'>): string {
  const title = `Bug: LabFlow ${clean(info.appVersion)} on ${osLabel(info)}`;
  const body = [
    `**LabFlow version:** ${clean(info.appVersion)}`,
    `**OS:** ${osLabel(info)}`,
    `**Architecture:** ${clean(info.arch)}`,
    '',
    '**What you did**',
    '',
    '**What you expected**',
    '',
    '**What happened**',
    '',
    '**Diagnostics**',
    'LabFlow copied its diagnostics to your clipboard. Paste them here (or use Help > Copy Diagnostics again).',
    '',
  ].join('\n');
  return `${ISSUES_NEW_URL}?${new URLSearchParams({ title, body }).toString()}`;
}
