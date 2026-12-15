import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ ipcMain: { handle: () => undefined }, dialog: {} }));
import { CompositeHost } from '../renderer/panel/composite/host';
import { serializeControl } from '../renderer/panel/composite/control-file';
import { dualReadout } from '../renderer/panel/composite/samples';
import { controlService, listControls } from './control-ipc';

describe('composite control files in the shell (I18)', () => {
  it('lists the project folder control files, reads them and saves them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-ctl-'));
    fs.mkdirSync(path.join(dir, 'controls'));
    fs.writeFileSync(path.join(dir, 'controls', 'dual.lfcontrol'), serializeControl(dualReadout()));
    fs.writeFileSync(path.join(dir, 'broken.lfcontrol'), '{');
    fs.writeFileSync(path.join(dir, 'main.lfp'), '{}');
    const svc = controlService(() => path.join(dir, 'P.lfproj'));
    expect(await svc.list()).toEqual([
      { path: 'broken.lfcontrol', name: 'broken' },
      { path: 'controls/dual.lfcontrol', name: 'Dual Readout' },
    ]);
    const doc = await svc.read(path.join(dir, 'controls', 'dual.lfcontrol'));
    expect(doc.name).toBe('Dual Readout');
    await expect(svc.read(path.join(dir, 'broken.lfcontrol'))).rejects.toThrow(/broken\.lfcontrol/);
    await svc.save(path.join(dir, 'copy.lfcontrol'), { ...doc, name: 'Copy' });
    expect((await svc.read(path.join(dir, 'copy.lfcontrol'))).name).toBe('Copy');
    await expect(svc.save(path.join(dir, 'x.json'), doc)).rejects.toThrow(/\.lfcontrol/);
    expect(await controlService(() => null).list()).toEqual([]);
    expect((await listControls(dir, 0)).map((e) => e.path)).toEqual(['broken.lfcontrol', 'copy.lfcontrol']);
  });

  it('New Control writes a starter that shows its value and reports face edits', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-ctl-'));
    const svc = controlService(() => null);
    const { path: p, doc } = await svc.create(path.join(dir, 'Gain'));
    expect(p).toBe(path.join(dir, 'Gain.lfcontrol'));
    expect(doc).toMatchObject({ name: 'Gain', valueType: { k: 'f64' } });
    const h = new CompositeHost(await svc.read(p));
    const reports: unknown[] = [];
    h.onReport = (v) => reports.push(v);
    h.init();
    expect(h.setValue(2.5).children).toMatchObject({ num: 2.5 });
    expect(h.setChild('num', 4).value).toBe(4);
    expect(reports).toEqual([4]);
    expect(h.state.errors).toEqual([]);
  });
});
