import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runAsync } from './test-helpers';

const dir = () => mkdtempSync(join(tmpdir(), 'lf-xl-'));

describe('excel nodes', () => {
  it('xl.writeTable at B3 then readTable B3:D5 returns the same values', async () => {
    const d = dir();
    const { wb } = await runAsync('xl.open', { path: 'a.xlsx' }, {}, { programDir: d });
    const data = [[1, 2, 3], [4, 5.5, 6], [7, 8, 9]];
    await runAsync('xl.writeTable', { wb, sheet: 'Data', cell: 'B3', data });
    const r = await runAsync('xl.readTable', { wb, sheet: 'Data', range: 'B3:D5' }, { as: 'number' });
    expect(r.data).toEqual(data);
  });
  it('saves, reopens and reads the header and text back', async () => {
    const d = dir();
    const a = await runAsync('xl.open', { path: 'b.xlsx' }, {}, { programDir: d });
    expect(a.created).toBe(true);
    await runAsync('xl.writeTable', { wb: a.wb, sheet: 'S', cell: 'A1', header: ['v', 'name'], data: [[1.5, 'x']] });
    await runAsync('xl.writeCell', { wb: a.wb, sheet: 'S', cell: 'C1', value: true });
    await runAsync('xl.save', { wb: a.wb });
    await runAsync('xl.close', { wb: a.wb });
    const b = await runAsync('xl.open', { path: 'b.xlsx' }, {}, { programDir: d });
    expect(b.created).toBe(false);
    const r = await runAsync('xl.readTable', { wb: b.wb, sheet: 'S', range: 'A1:C2' });
    expect(r.data).toEqual([['v', 'name', 'true'], ['1.5', 'x', '']]);
  });
  it('refuses a bad cell, a missing sheet, a closed workbook and a text cell in number mode', async () => {
    const d = dir();
    const { wb } = await runAsync('xl.open', { path: 'c.xlsx' }, {}, { programDir: d });
    await expect(runAsync('xl.writeCell', { wb, cell: '3B', value: 1 })).rejects.toThrow('not a cell address');
    await expect(runAsync('xl.readTable', { wb, sheet: 'Nope', range: 'A1' })).rejects.toThrow('no sheet named "Nope"');
    await runAsync('xl.writeCell', { wb, cell: 'A1', value: 'hi' });
    await expect(runAsync('xl.readTable', { wb, range: 'A1' }, { as: 'number' })).rejects.toThrow('Cell A1 holds "hi"');
    await runAsync('xl.close', { wb });
    await expect(runAsync('xl.save', { wb })).rejects.toThrow('not open');
  });
});
