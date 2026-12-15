import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../shared/ipc';
import { registerTestFlowLinks } from './testflow-links';

function setup() {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const openExternal = vi.fn(async (_url: string) => undefined);
  registerTestFlowLinks({ handle: (c, l) => void handlers.set(c, l) }, { openExternal });
  return { handlers, openExternal };
}

describe('TestFlow links in the top bar', () => {
  it('the TestFlow Agent button opens TestFlow in the browser at a fixed URL', async () => {
    const { handlers, openExternal } = setup();
    expect(IPC.appOpenTestFlow).toBe('app:openTestFlow');
    // Whatever the renderer passes is ignored: the URL is fixed in main.
    await handlers.get(IPC.appOpenTestFlow)!({}, 'https://evil.example/');
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('https://app.testflowinc.com/?utm_source=labflow&utm_medium=app&utm_campaign=agent-button');
  });

  it('Sign in and Sign up open their pages in the browser', async () => {
    const { handlers, openExternal } = setup();
    await handlers.get(IPC.appOpenSignIn)!({});
    await handlers.get(IPC.appOpenSignUp)!({});
    expect(openExternal.mock.calls.map((c) => c[0])).toEqual([
      'https://app.testflowinc.com/?utm_source=labflow&utm_medium=app&utm_campaign=sign-in',
      'https://app.testflowinc.com/sign-up?utm_source=labflow&utm_medium=app&utm_campaign=labflow&utm_content=signup',
    ]);
    for (const url of openExternal.mock.calls.map((c) => c[0])) expect(url.startsWith('https://app.testflowinc.com/')).toBe(true);
  });
});
