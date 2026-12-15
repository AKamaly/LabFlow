// TDMS nodes: round trips through the nodes, properties, waveforms, modes and errors.
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePorts } from '../registry';
import { TdmsModel } from '../tdms/format';
import { attrTable } from '../../shared/types/variant';
import { closeRunHandles } from './handles';
import { runAsync, testRegistry } from './test-helpers';

const dir = () => mkdtempSync(join(tmpdir(), 'lf-tdms-'));
const ok = (r: Record<string, any>) => {
  expect(r.errOut?.status, r.errOut?.source).toBe(false);
  return r;
};

async function openFile(path: string, mode = 'replace', extra: Record<string, unknown> = {}) {
  return ok(await runAsync('tdms.open', { path }, { mode, ...extra })).ref as string;
}

describe('TDMS nodes', () => {
  it('round-trips numbers, text, true/false and times, and lists the contents', async () => {
    const d = dir();
    const path = join(d, 'run.tdms');
    const ref = await openFile(path);
    ok(await runAsync('tdms.write', { ref, group: 'Measurements', channel: 'Vout', data: [3.3, 3.31, 3.29] }));
    ok(await runAsync('tdms.write', { ref, group: 'Measurements', channel: 'Vout', data: 3.32 }));
    ok(await runAsync('tdms.write', { ref, group: 'Measurements', channel: 'Label', data: ['a', 'b'] }));
    ok(await runAsync('tdms.write', { ref, group: 'Flags', channel: 'Pass', data: [true, false, true] }));
    ok(await runAsync('tdms.write', { ref, group: 'Flags', channel: 'When', data: [1_700_000_000_000] }, { type: 'time' }));
    ok(await runAsync('tdms.write', { ref, group: 'Flags', channel: 'Code', data: [1, 2, 300] }, { type: 'u16' }));
    const r = ok(await runAsync('tdms.read', { ref, group: 'Measurements', channel: 'Vout' }));
    expect(r.data).toEqual([3.3, 3.31, 3.29, 3.32]);
    expect(r.total).toBe(4);
    expect(ok(await runAsync('tdms.read', { ref, group: 'Measurements', channel: 'Vout', offset: 1, count: 2 })).data).toEqual([3.31, 3.29]);
    expect(ok(await runAsync('tdms.read', { ref, group: 'Measurements', channel: 'Label' }, { type: 'string' })).data).toEqual(['a', 'b']);
    expect(ok(await runAsync('tdms.read', { ref, group: 'Flags', channel: 'Pass' }, { type: 'bool' })).data).toEqual([true, false, true]);
    expect(ok(await runAsync('tdms.read', { ref, group: 'Flags', channel: 'When' }, { type: 'time' })).data[0]).toBeCloseTo(1_700_000_000_000, 3);
    expect(ok(await runAsync('tdms.read', { ref, group: 'Flags', channel: 'Code' })).data).toEqual([1, 2, 300]);
    const l = ok(await runAsync('tdms.list', { ref }));
    expect(l.groups).toEqual(['Measurements', 'Flags']);
    expect(l.channels).toEqual([
      { group: 'Measurements', channel: 'Vout', type: 'f64', length: 4 },
      { group: 'Measurements', channel: 'Label', type: 'string', length: 2 },
      { group: 'Flags', channel: 'Pass', type: 'bool', length: 3 },
      { group: 'Flags', channel: 'When', type: 'time', length: 1 },
      { group: 'Flags', channel: 'Code', type: 'u16', length: 3 },
    ]);
    expect(ok(await runAsync('tdms.list', { ref, group: 'Flags' })).channels).toHaveLength(3);
    ok(await runAsync('tdms.close', { ref }));

    // A fresh open of the file on disk reads the same values back.
    const ref2 = await openFile(path, 'open', { readOnly: true });
    expect(ok(await runAsync('tdms.read', { ref: ref2, group: 'Measurements', channel: 'Vout' })).data).toEqual([3.3, 3.31, 3.29, 3.32]);
    expect(ok(await runAsync('tdms.getProps', { ref: ref2 })).names).toEqual(['name']);
    expect(ok(await runAsync('tdms.getProps', { ref: ref2 })).values).toEqual(['run']);
    const w = await runAsync('tdms.write', { ref: ref2, group: 'Measurements', channel: 'Vout', data: [1] });
    expect(w.errOut).toMatchObject({ status: true, code: 6102 });
    expect(w.errOut.source).toContain('read only');
    ok(await runAsync('tdms.close', { ref: ref2 }));
  });

  it('writes a waveform and reads it back as a waveform, with its time base', async () => {
    const path = join(dir(), 'wf.tdms');
    const ref = await openFile(path);
    const t0 = Date.UTC(2026, 11, 14, 9, 30, 0);
    ok(await runAsync('tdms.write', { ref, group: 'Scope', channel: 'CH1', data: { t0, dt: 0.001, y: [0, 0.5, 1, 0.5] } }));
    ok(await runAsync('tdms.write', { ref, group: 'Scope', channel: 'CH1', data: { t0: t0 + 4, dt: 0.001, y: [0, -0.5] } }));
    const r = ok(await runAsync('tdms.read', { ref, group: 'Scope', channel: 'CH1', offset: 2 }, { type: 'waveform' }));
    expect(r.data.dt).toBe(0.001);
    expect(r.data.t0).toBeCloseTo(t0 + 2, 6);
    expect(r.data.y).toEqual([1, 0.5, 0, -0.5]);
    const p = ok(await runAsync('tdms.getProps', { ref, group: 'Scope', channel: 'CH1' }));
    expect(p.names).toEqual(['wf_start_time', 'wf_increment', 'wf_start_offset', 'wf_samples']);
    expect(attrTable(p.properties).get('wf_increment')).toBe(0.001);
    expect(attrTable(p.properties).get('wf_start_time')).toBeCloseTo(t0, 6);
    await closeRunHandles('test-run');
  });

  it('sets typed properties on the file, a group and a channel, and replaces a value', async () => {
    const path = join(dir(), 'props.tdms');
    const ref = await openFile(path);
    const fields = [{ name: 'operator', type: { k: 'string' } }, { name: 'serial', type: { k: 'i32' } }, { name: 'gain', type: { k: 'f64' } },
      { name: 'ok', type: { k: 'bool' } }, { name: 'stamp', type: { k: 'time' } }, { name: 'big', type: { k: 'i64' } }, { name: 'limits', type: { k: 'array', of: { k: 'f64' } } }];
    const props = { operator: 'Ana', serial: 42, gain: 1.5, ok: true, stamp: 86_400_000, big: 2n ** 40n, limits: [1, 2] };
    ok(await runAsync('tdms.setProps', { ref, properties: { author: 'LabFlow' } }));
    ok(await runAsync('tdms.setProps', { ref, group: 'G', properties: props }, { wired: { k: 'record', fields } }));
    ok(await runAsync('tdms.setProps', { ref, group: 'G', properties: { gain: 2.5 } }));
    ok(await runAsync('tdms.setProps', { ref, group: 'G', channel: 'C', properties: { unit_string: 'V' } }));
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'C', data: [1, 2] }));
    await runAsync('tdms.close', { ref });

    // Read the file with a fresh model to check the stored types.
    const m = new TdmsModel();
    m.addSegments(new Uint8Array(readFileSync(path)));
    const g = m.objects.get("/'G'")!.properties;
    expect(g.get('operator')).toEqual({ code: 0x20, value: 'Ana' });
    expect(g.get('serial')).toEqual({ code: 3, value: 42 });
    expect(g.get('gain')).toEqual({ code: 10, value: 2.5 });
    expect(g.get('ok')).toEqual({ code: 0x21, value: true });
    expect(g.get('stamp')!.code).toBe(0x44);
    expect(g.get('big')).toEqual({ code: 4, value: 2n ** 40n });
    expect(g.get('limits')).toEqual({ code: 0x20, value: '[1,2]' });
    expect(m.objects.get('/')!.properties.get('author')!.value).toBe('LabFlow');
    expect(m.objects.get("/'G'/'C'")!.properties.get('unit_string')!.value).toBe('V');
    expect(m.read("/'G'/'C'")).toEqual([1, 2]);

    const ref2 = await openFile(path, 'open');
    const p = ok(await runAsync('tdms.getProps', { ref: ref2, group: 'G' }));
    expect(p.values).toEqual(['Ana', '42', '2.5', 'true', '1970-01-02T00:00:00.000Z', '1099511627776', '[1,2]']);
    expect(p.properties.type.fields.map((f: any) => f.type.k)).toEqual(['string', 'f64', 'f64', 'bool', 'time', 'i64', 'string']);
    await runAsync('tdms.close', { ref: ref2 });
  });

  it('modes: open needs the file, create refuses an existing one, openOrCreate makes it', async () => {
    const d = dir();
    const path = join(d, 'sub', 'm.tdms');
    const a = await runAsync('tdms.open', { path }, { mode: 'open' });
    expect(a.errOut).toMatchObject({ status: true, code: 6101 });
    expect(a.errOut.source).toContain('does not exist');
    const ref = await openFile(path, 'openOrCreate');
    expect(existsSync(path)).toBe(true);
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'C', data: [1] }));
    await runAsync('tdms.close', { ref });
    const b = await runAsync('tdms.open', { path }, { mode: 'create' });
    expect(b.errOut).toMatchObject({ status: true, code: 6101 });
    // openOrCreate on an existing file appends.
    const ref2 = await openFile(path, 'openOrCreate');
    ok(await runAsync('tdms.write', { ref: ref2, group: 'G', channel: 'C', data: [2] }));
    expect(ok(await runAsync('tdms.read', { ref: ref2, group: 'G', channel: 'C' })).data).toEqual([1, 2]);
    await runAsync('tdms.close', { ref: ref2 });
    // replace starts over.
    const ref3 = await openFile(path, 'replace');
    expect(ok(await runAsync('tdms.list', { ref: ref3 })).channels).toEqual([]);
    await runAsync('tdms.close', { ref: ref3 });
  });

  it('a file that is not TDMS is error 6104', async () => {
    const path = join(dir(), 'bad.tdms');
    writeFileSync(path, 'not a tdms file, just text that is long enough');
    const r = await runAsync('tdms.open', { path }, { mode: 'open' });
    expect(r.errOut).toMatchObject({ status: true, code: 6104 });
  });

  it('a missing channel names what the file has; a wrong type says how to fix it', async () => {
    const ref = await openFile(join(dir(), 'e.tdms'));
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'V', data: [1, 2] }));
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'T', data: ['x'] }));
    const r = await runAsync('tdms.read', { ref, group: 'G', channel: 'W' });
    expect(r.errOut).toMatchObject({ status: true, code: 6103 });
    expect(r.errOut.source).toContain('"V", "T"');
    const g = await runAsync('tdms.read', { ref, group: 'H', channel: 'W' });
    expect(g.errOut.source).toContain('Its groups are "G"');
    const t = await runAsync('tdms.read', { ref, group: 'G', channel: 'T' });
    expect(t.errOut.source).toContain('cannot be read as numbers');
    // A value that does not fit the chosen type, and a type change on an existing channel.
    const big = await runAsync('tdms.write', { ref, group: 'G', channel: 'B', data: [300] }, { type: 'u8' });
    expect(big.errOut).toMatchObject({ status: true, code: 6105 });
    expect(big.errOut.source).toContain('does not fit in u8');
    const change = await runAsync('tdms.write', { ref, group: 'G', channel: 'V', data: [1] }, { type: 'i32' });
    expect(change.errOut).toMatchObject({ status: true, code: 6102 });
    // auto follows the existing channel's type.
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'T', data: [5] }));
    expect(ok(await runAsync('tdms.read', { ref, group: 'G', channel: 'T' }, { type: 'string' })).data).toEqual(['x', '5']);
    await runAsync('tdms.close', { ref });
    const after = await runAsync('tdms.read', { ref, group: 'G', channel: 'V' });
    expect(after.errOut.source).toContain('TDMS file is not open');
  });

  it('the wired type picks the stored type in auto mode; a list of lists is refused at compile time', () => {
    const def = testRegistry().get('tdms.write')!;
    expect(def.inferConfig!({ type: 'auto' }, { data: { k: 'array', of: { k: 'i32' } } })).toEqual({ config: { type: 'auto', wired: { k: 'array', of: { k: 'i32' } } } });
    expect(def.inferConfig!({}, { data: { k: 'array', of: { k: 'array', of: { k: 'f64' } } } })).toMatchObject({ error: expect.stringContaining('list of lists') });
    const read = testRegistry().get('tdms.read')!;
    expect(resolvePorts(read, { type: 'waveform' }, { ref: { k: 'session' }, group: { k: 'string' }, channel: { k: 'string' } }))
      .toMatchObject({ outputs: [{ id: 'ref' }, { id: 'data', type: { k: 'waveform' } }, { id: 'total' }, { id: 'errOut' }] });
  });

  it('i32 wired data is stored as i32 and i64 as i64', async () => {
    const path = join(dir(), 'ints.tdms');
    const ref = await openFile(path);
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'I', data: [1, -2] }, { wired: { k: 'array', of: { k: 'i32' } } }));
    ok(await runAsync('tdms.write', { ref, group: 'G', channel: 'L', data: [5n] }, { wired: { k: 'array', of: { k: 'i64' } } }));
    const l = ok(await runAsync('tdms.list', { ref }));
    expect(l.channels.map((c: any) => c.type)).toEqual(['i32', 'i64']);
    expect(ok(await runAsync('tdms.read', { ref, group: 'G', channel: 'L' }, { type: 'i64' })).data).toEqual([5n]);
    await runAsync('tdms.close', { ref });
  });
});
