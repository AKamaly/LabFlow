// Files handed to LabFlow on the command line (Windows file association, second launch) or by macOS.
import { describe, expect, it } from 'vitest';
import { docPathsFromArgv, docQueue, openDocs } from './open-files';

describe('files from the command line', () => {
  const files = new Set(['C:\\p\\a.lfp', 'C:\\p\\Bench.LFPROJ', 'C:\\work\\b.lfp', '/Users/me/c.lfp']);
  const isFile = (p: string) => files.has(p);

  it('takes existing .lfp and .lfproj arguments on Windows, made absolute against the launch folder', () => {
    const argv = ['C:\\Program Files\\LabFlow\\LabFlow.exe', '--allow-file-access-from-files', 'C:\\p\\a.lfp', 'b.lfp', 'C:\\p\\Bench.LFPROJ', 'C:\\p\\missing.lfp', 'C:\\p\\notes.txt', 'C:\\p\\a.lfp'];
    expect(docPathsFromArgv(argv, { cwd: 'C:\\work', isFile, platform: 'win32' })).toEqual(['C:\\p\\a.lfp', 'C:\\work\\b.lfp', 'C:\\p\\Bench.LFPROJ']);
  });

  it('skips the executable and the dev app folder, and reads posix paths elsewhere', () => {
    expect(docPathsFromArgv(['/x/Electron', '.', '/Users/me/c.lfp'], { cwd: '/repo', isFile, platform: 'darwin' })).toEqual(['/Users/me/c.lfp']);
    expect(docPathsFromArgv(['C:\\p\\a.lfp'], { isFile, platform: 'win32' })).toEqual([]);
  });

  it('opens a project as the project and a program in a tab, and reports each failure', async () => {
    const calls: string[] = [];
    const errors: string[] = [];
    await openDocs(['C:\\p\\Bench.lfproj', 'C:\\p\\a.lfp', 'C:\\p\\bad.lfp'], {
      openProject: async (p) => { calls.push(`project ${p}`); return { ok: true }; },
      openProgram: async (p) => { calls.push(`program ${p}`); return p.includes('bad') ? { ok: false, error: 'broken' } : { ok: true }; },
      onError: (p, e) => errors.push(`${p}: ${e}`),
    });
    expect(calls).toEqual(['project C:\\p\\Bench.lfproj', 'program C:\\p\\a.lfp', 'program C:\\p\\bad.lfp']);
    expect(errors).toEqual(['C:\\p\\bad.lfp: broken']);
  });

  it('holds paths until the window is ready, then passes them straight through', () => {
    const opened: string[][] = [];
    const q = docQueue((p) => opened.push(p));
    q.add(['/a.lfp']);
    q.add([]);
    q.add(['/b.lfp']);
    expect(opened).toEqual([]);
    q.ready();
    q.add(['/c.lfp']);
    expect(opened).toEqual([['/a.lfp', '/b.lfp'], ['/c.lfp']]);
  });
});
