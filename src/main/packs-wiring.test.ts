import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({ dialog: {}, ipcMain: {}, protocol: {} }));
import { packRequestFor } from './packs-wiring';

describe('packs after a crash loop', () => {
  it('safe mode loads no pack folders; normal mode passes the request through', () => {
    const req = { dirs: ['/u/packs/bad', '/p/packs/x'], disabled: ['y'] };
    expect(packRequestFor(req, true)).toEqual({ dirs: [], disabled: ['y'] });
    expect(packRequestFor(req, false)).toBe(req);
  });
});
