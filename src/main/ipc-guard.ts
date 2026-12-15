// Every IPC handler checks its sender. Only the top frame of a LabFlow window may call main: a
// subframe, a hidden helper window (the PDF printer) or any other web contents is refused. The guard wraps
// ipcMain.handle / handleOnce / on / once once, before any module registers a channel, so no call site changes.
// No Electron import here, so it unit-tests with a fake ipcMain.

/** The parts of an IPC event the guard reads. */
export interface IpcEventLike {
  sender: unknown;
  senderFrame?: unknown;
}

export interface IpcMainLike {
  handle(channel: string, listener: (e: IpcEventLike, ...args: unknown[]) => unknown): void;
  handleOnce(channel: string, listener: (e: IpcEventLike, ...args: unknown[]) => unknown): void;
  on(channel: string, listener: (e: IpcEventLike, ...args: unknown[]) => void): unknown;
  once(channel: string, listener: (e: IpcEventLike, ...args: unknown[]) => void): unknown;
}

export const UNTRUSTED_SENDER = 'LabFlow refused a request from a page that is not one of its windows.';

const GUARDED = Symbol.for('labflow.ipcGuard');

/**
 * Wraps the ipcMain registration methods so every listener first asks `trusted(event)`. An untrusted `handle` call
 * rejects with UNTRUSTED_SENDER; an untrusted `on` message is dropped. Installing twice is a no-op.
 */
export function installIpcGuard(ipc: IpcMainLike, trusted: (e: IpcEventLike) => boolean): void {
  const target = ipc as IpcMainLike & { [GUARDED]?: boolean };
  if (target[GUARDED]) return;
  target[GUARDED] = true;
  for (const m of ['handle', 'handleOnce'] as const) {
    const orig = ipc[m].bind(ipc);
    ipc[m] = (channel, listener) => orig(channel, (e, ...args) => {
      if (!trusted(e)) throw new Error(UNTRUSTED_SENDER);
      return listener(e, ...args);
    });
  }
  for (const m of ['on', 'once'] as const) {
    const orig = ipc[m].bind(ipc);
    ipc[m] = (channel, listener) => orig(channel, (e, ...args) => {
      if (!trusted(e)) {
        // A sendSync caller would wait for ever without an answer.
        (e as { returnValue?: unknown }).returnValue = null;
        return;
      }
      listener(e, ...args);
    });
  }
}

/** A frame the guard can check. A top frame has no parent. */
export interface FrameLike { url: string; parent: unknown }

/**
 * The default trust rule: the sender is a window LabFlow made, the frame is that window's top frame, and its URL is
 * the app's page. A Classic window (opened by the main window on about:blank) may also be at about:blank.
 */
export function isTrustedSender(e: IpcEventLike, o: {
  windowKind(sender: unknown): 'main' | 'classic' | null;
  appUrl(url: string): boolean;
}): boolean {
  const kind = o.windowKind(e.sender);
  if (!kind) return false;
  const frame = e.senderFrame as FrameLike | null | undefined;
  if (!frame || frame.parent) return false;
  return o.appUrl(frame.url) || (kind === 'classic' && frame.url === 'about:blank');
}

/**
 * A file: URL in one spelling. Node's pathToFileURL and Chromium escape differently: Node writes '~' as '%7E'
 * (a Windows 8.3 folder such as C:\Users\RUNNER~1), Chromium keeps '~'. So the path is compared decoded, and a
 * Windows drive path without regard to case (the file system ignores it, and the drive letter's case varies).
 */
function fileKey(u: string): string {
  if (!/^file:/i.test(u)) return u;
  let path: string;
  try {
    const x = new URL(u);
    path = `${x.host}|${decodeURIComponent(x.pathname)}`;
  } catch {
    return u;
  }
  return /^\|\/[A-Za-z]:\//.test(path) ? path.toLowerCase() : path;
}

/** True for the app page: the built renderer's index.html (any hash) or the dev server, and nothing else. */
export function appUrlMatcher(o: { rendererIndexUrl: string; devUrl?: string }): (url: string) => boolean {
  const strip = (u: string) => u.split('#')[0].split('?')[0];
  const dev = o.devUrl ? new URL(o.devUrl).origin : null;
  const index = fileKey(strip(o.rendererIndexUrl));
  return (url) => {
    if (fileKey(strip(url)) === index) return true;
    if (!dev) return false;
    try {
      return new URL(url).origin === dev;
    } catch {
      return false;
    }
  };
}
