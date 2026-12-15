import { beforeEach, describe, expect, it } from 'vitest';
import { newProgram } from '../../shared/model/schema';
import { dualReadout } from '../panel/composite/samples';
import { compositeOp, controlAbs, makeLoadControl, refreshControls, setControlsIo, useControls } from './controls-store';

describe('composite controls in the shell (I18)', () => {
  const reads: string[] = [];
  beforeEach(() => {
    reads.length = 0;
    useControls.setState({ list: [], docs: {}, version: 0 });
    setControlsIo({
      list: async () => ({ ok: true, value: [{ path: 'ctl/dual.lfcontrol', name: 'Dual Readout' }] }),
      read: async (p) => {
        reads.push(p);
        return p.endsWith('dual.lfcontrol') ? { ok: true, value: dualReadout() } : { ok: false, error: 'missing' };
      },
    });
  });

  it('resolves project-relative control paths', () => {
    expect(controlAbs('ctl/dual.lfcontrol', '/p')).toBe('/p/ctl/dual.lfcontrol');
    expect(controlAbs('/abs/x.lfcontrol', '/p')).toBe('/abs/x.lfcontrol');
    expect(controlAbs('x.lfcontrol', null)).toBe('x.lfcontrol');
  });

  it('loadControl starts one read, then gives the cached doc; a bad file stays missing', async () => {
    const load = makeLoadControl('/p');
    expect(load('ctl/dual.lfcontrol')).toBeUndefined();
    expect(load('ctl/dual.lfcontrol')).toBeUndefined();
    await new Promise((r) => setTimeout(r, 0));
    expect(reads).toEqual(['/p/ctl/dual.lfcontrol']);
    expect(load('ctl/dual.lfcontrol')?.name).toBe('Dual Readout');
    expect(useControls.getState().version).toBe(1);
    load('gone.lfcontrol');
    await new Promise((r) => setTimeout(r, 0));
    expect(load('gone.lfcontrol')).toBeUndefined();
    expect(reads).toHaveLength(2);
  });

  it('refresh lists the files and drops the cache; a pick places the composite below the panel', async () => {
    await refreshControls();
    expect(useControls.getState().list).toEqual([{ path: 'ctl/dual.lfcontrol', name: 'Dual Readout' }]);
    const doc = newProgram('P');
    const { op, label } = await compositeOp(doc, 'ctl/dual.lfcontrol', 'indicator', '/p');
    expect(label).toBe('Add Dual Readout');
    expect(op).toMatchObject({ op: 'addPanelItem', item: { kind: 'composite', role: 'indicator', props: { path: 'ctl/dual.lfcontrol' }, w: 248, h: 56 } });
    await expect(compositeOp(doc, 'gone.lfcontrol', 'control', '/p')).rejects.toThrow(/could not read the control gone/);
  });
});
