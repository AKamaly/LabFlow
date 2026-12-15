// The top bar's TestFlow links: the TestFlow Agent button, Sign in and Sign up. Each opens a fixed https URL in the
// user's browser. The URLs live in main (src/shared/links.ts); the renderer only names which one.
import { IPC } from '../shared/ipc';
import { SIGN_IN_URL, SIGN_UP_URL, TESTFLOW_AGENT_URL } from '../shared/links';

interface IpcLike {
  handle(channel: string, listener: (...args: unknown[]) => unknown): void;
}
interface ShellLike {
  openExternal(url: string): Promise<void>;
}

export function registerTestFlowLinks(ipc: IpcLike, shell: ShellLike): void {
  ipc.handle(IPC.appOpenTestFlow, () => shell.openExternal(TESTFLOW_AGENT_URL));
  ipc.handle(IPC.appOpenSignIn, () => shell.openExternal(SIGN_IN_URL));
  ipc.handle(IPC.appOpenSignUp, () => shell.openExternal(SIGN_UP_URL));
}
