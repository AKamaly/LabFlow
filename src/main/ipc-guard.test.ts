import { describe, expect, it } from 'vitest';
import { appUrlMatcher, installIpcGuard, isTrustedSender, UNTRUSTED_SENDER, type IpcEventLike, type IpcMainLike } from './ipc-guard';

function fakeIpc() {
  const handlers = new Map<string, (e: IpcEventLike, ...a: unknown[]) => unknown>();
  const ipc: IpcMainLike = {
    handle: (c, l) => { handlers.set(c, l); },
    handleOnce: (c, l) => { handlers.set(c, l); },
    on: (c, l) => { handlers.set(c, l); },
    once: (c, l) => { handlers.set(c, l); },
  };
  return { ipc, handlers };
}

const MAIN = { id: 'main' };
const CLASSIC = { id: 'classic' };
const PDF = { id: 'pdf' };
const APP = 'file:///Applications/LabFlow.app/Contents/Resources/app.asar/out/renderer/index.html';
const rule = (e: IpcEventLike) => isTrustedSender(e, {
  windowKind: (s) => (s === MAIN ? 'main' : s === CLASSIC ? 'classic' : null),
  appUrl: appUrlMatcher({ rendererIndexUrl: APP }),
});

describe('IPC sender guard', () => {
  it('handlers registered after the guard refuse untrusted senders', async () => {
    const { ipc, handlers } = fakeIpc();
    installIpcGuard(ipc, rule);
    const calls: unknown[] = [];
    ipc.handle('doc:save', (_e, ...a) => (calls.push(a), 'ok'));
    ipc.on('run:event', (_e, ...a) => { calls.push(a); });
    const h = handlers.get('doc:save')!;
    expect(h({ sender: MAIN, senderFrame: { url: `${APP}#runtime`, parent: null } }, 1)).toBe('ok');
    // A subframe of our window.
    expect(() => h({ sender: MAIN, senderFrame: { url: APP, parent: {} } }, 2)).toThrow(UNTRUSTED_SENDER);
    // The hidden PDF window, or any other web contents.
    expect(() => h({ sender: PDF, senderFrame: { url: 'data:text/html,x', parent: null } }, 3)).toThrow(UNTRUSTED_SENDER);
    // Our window, navigated somewhere else.
    expect(() => h({ sender: MAIN, senderFrame: { url: 'https://evil.example/', parent: null } }, 4)).toThrow(UNTRUSTED_SENDER);
    // A destroyed frame.
    expect(() => h({ sender: MAIN, senderFrame: null }, 5)).toThrow(UNTRUSTED_SENDER);
    handlers.get('run:event')!({ sender: PDF, senderFrame: { url: APP, parent: null } }, 6);
    expect(calls).toEqual([[1]]);
  });

  it('a Classic window may be at about:blank; the main window may not', () => {
    expect(rule({ sender: CLASSIC, senderFrame: { url: 'about:blank', parent: null } })).toBe(true);
    expect(rule({ sender: MAIN, senderFrame: { url: 'about:blank', parent: null } })).toBe(false);
  });

  it('the dev server origin counts as the app only when given', () => {
    const m = appUrlMatcher({ rendererIndexUrl: APP, devUrl: 'http://localhost:5173/' });
    expect(m('http://localhost:5173/#runtime')).toBe(true);
    expect(m('http://localhost:5174/')).toBe(false);
    expect(appUrlMatcher({ rendererIndexUrl: APP })('http://localhost:5173/')).toBe(false);
    expect(m('file:///tmp/evil.html')).toBe(false);
  });

  it('the app page matches however its file URL is escaped (Windows 8.3 folders, drive letter case)', () => {
    // Node's pathToFileURL writes '~' as %7E; Chromium reports the loaded page with '~'.
    const win = appUrlMatcher({ rendererIndexUrl: 'file:///C:/Users/RUNNER%7E1/AppData/Local/Temp/Adder/resources/app.asar/out/renderer/index.html' });
    expect(win('file:///C:/Users/RUNNER~1/AppData/Local/Temp/Adder/resources/app.asar/out/renderer/index.html#runtime')).toBe(true);
    expect(win('file:///c:/Users/RUNNER~1/AppData/Local/Temp/Adder/resources/app.asar/out/renderer/index.html')).toBe(true);
    expect(win('file:///C:/Users/RUNNER~1/AppData/Local/Temp/Other/resources/app.asar/out/renderer/index.html')).toBe(false);
    const mac = appUrlMatcher({ rendererIndexUrl: 'file:///Users/me/My%20Apps/Lab~1/LabFlow.app/Contents/Resources/app.asar/out/renderer/index.html' });
    expect(mac('file:///Users/me/My%20Apps/Lab~1/LabFlow.app/Contents/Resources/app.asar/out/renderer/index.html')).toBe(true);
    // A Mac path keeps its case: another folder that differs only in case is not the app.
    expect(mac('file:///users/me/My%20Apps/Lab~1/LabFlow.app/Contents/Resources/app.asar/out/renderer/index.html')).toBe(false);
    expect(mac('file:///tmp/evil.html')).toBe(false);
  });

  it('installs once', () => {
    const { ipc, handlers } = fakeIpc();
    installIpcGuard(ipc, () => true);
    installIpcGuard(ipc, () => false);
    ipc.handle('x', () => 1);
    expect(handlers.get('x')!({ sender: MAIN })).toBe(1);
  });
});
