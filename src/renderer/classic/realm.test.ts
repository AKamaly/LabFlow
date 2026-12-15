import { describe, expect, it } from 'vitest';
import { installCrossRealmResizeObserver } from './realm';

type Call = [string, string, unknown];
function fakeRealm(name: string, log: Call[]) {
  const realm: { ResizeObserver: typeof ResizeObserver; closed?: boolean } = {
    ResizeObserver: class {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) { this.cb = cb; }
      observe(el: unknown) { log.push([name, 'observe', el]); this.cb([{ target: el } as ResizeObserverEntry], this as unknown as ResizeObserver); }
      unobserve(el: unknown) { log.push([name, 'unobserve', el]); }
      disconnect() { log.push([name, 'disconnect', null]); }
    } as unknown as typeof ResizeObserver,
  };
  return realm;
}
const el = (view: unknown) => ({ ownerDocument: { defaultView: view } }) as unknown as Element;

describe('installCrossRealmResizeObserver', () => {
  it('observes elements of another window with that window\'s observer, and its own with the native one', () => {
    const log: Call[] = [];
    const main = fakeRealm('main', log);
    const child = fakeRealm('child', log);
    installCrossRealmResizeObserver(main);
    const seen: unknown[] = [];
    const ro = new main.ResizeObserver((entries, obs) => { seen.push(entries[0].target); expect(obs).toBe(ro); });
    const mine = el(main);
    const theirs = el(child);
    ro.observe(mine);
    ro.observe(theirs);
    ro.unobserve(theirs);
    ro.disconnect();
    expect(log.map(([n, op]) => `${n}.${op}`)).toEqual(['main.observe', 'child.observe', 'child.unobserve', 'main.disconnect', 'child.disconnect']);
    expect(seen).toEqual([mine, theirs]);
  });

  it('installs once', () => {
    const main = fakeRealm('main', []);
    installCrossRealmResizeObserver(main);
    const first = main.ResizeObserver;
    installCrossRealmResizeObserver(main);
    expect(main.ResizeObserver).toBe(first);
  });
});
