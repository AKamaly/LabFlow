// Real .NET through node-api-dotnet in the native host. Runs only when this machine has a .NET 8+ runtime.
import { afterAll, describe, expect, it } from 'vitest';
import { runAsync } from '../nodes/test-helpers';
import { detectDotnet, findDotnetRuntime, HostDotnet, setDotnetAdapter } from './dotnet';

const adapter = detectDotnet();
const status = adapter.status();
if (!status.ok) console.warn(`SKIPPED real .NET tests: ${status.message}`);

describe('findDotnetRuntime', () => {
  it('returns null when nothing is installed at the given roots', () => {
    const r = findDotnetRuntime({ PATH: '', DOTNET_ROOT: '/nowhere' });
    // Standard roots are always checked, so a machine with .NET still finds it.
    if (r) expect(r.major).toBeGreaterThanOrEqual(8);
    else expect(r).toBeNull();
  });
});

describe.skipIf(!status.ok)('real .NET (node-api-dotnet)', () => {
  setDotnetAdapter(adapter);
  afterAll(async () => {
    setDotnetAdapter(undefined);
    if (adapter instanceof HostDotnet) await adapter.host.dispose();
  });

  it('constructs an object, reads a property, calls a method and a static method', async () => {
    const { object } = await runAsync('dotnet.new', { a: 1, b: 2, c: 3 }, {
      type: 'System.Version', params: [{ name: 'a', type: 'i32' }, { name: 'b', type: 'i32' }, { name: 'c', type: 'i32' }],
    });
    expect(object).toMatch(/^dotnet:\d+:\d+$/);
    expect(await runAsync('dotnet.get', { object }, { type: 'System.Version', property: 'Major', valueType: 'i32' })).toEqual({ object, value: 1 });
    expect(await runAsync('dotnet.call', { object }, { type: 'System.Version', method: 'ToString', ret: 'string' })).toEqual({ object, ret: '1.2.3' });
    expect(await runAsync('dotnet.call', { x: 3, y: 7 }, {
      type: 'System.Math', method: 'Max', static: true, ret: 'f64', params: [{ name: 'x', type: 'f64' }, { name: 'y', type: 'f64' }],
    })).toEqual({ ret: 7 });
  }, 60_000);

  it('sets a property and reads it back', async () => {
    const { object } = await runAsync('dotnet.new', { m: 'boom' }, { type: 'System.Exception', params: [{ name: 'm', type: 'string' }] });
    await runAsync('dotnet.set', { object, value: 'labflow' }, { type: 'System.Exception', property: 'Source', valueType: 'string' });
    expect((await runAsync('dotnet.get', { object }, { type: 'System.Exception', property: 'Source', valueType: 'string' })).value).toBe('labflow');
  }, 60_000);

  it('an unknown type is a plain error', async () => {
    await expect(runAsync('dotnet.new', {}, { type: 'System.NoSuchType' })).rejects.toThrow('The .NET type System.NoSuchType was not found.');
  }, 60_000);
});
