import { describe, expect, it } from 'vitest';
import { hostDeps } from './host-deps';

describe('host dependencies', () => {
  it('registers the whole node catalog', () => {
    const { registry } = hostDeps();
    expect(registry.list().length).toBeGreaterThan(200);
    for (const kind of ['num.add', 'instr.open', 'ctl.pid', 'dsp.butterworth', 'rpt.save']) expect(registry.get(kind), kind).toBeDefined();
  });

  it('builds a real SessionPool that resolves project aliases and talks to SIM instruments', async () => {
    const pool = hostDeps().sessions({ Meter: 'SIM::DMM' });
    const id = await pool.open('Meter');
    expect(pool.info(id)).toMatchObject({ resource: 'SIM::DMM', simulated: true });
    expect(await pool.query(id, '*IDN?', new AbortController().signal)).toMatch(/DMM/);
    await pool.closeAll();
    expect(typeof pool.discover).toBe('function');
  });
});

describe('host dependencies, packs (I17)', () => {
  it('the registry is the PackHost registry, and the server reloads packs and answers pack ports', async () => {
    const { createEngineServer } = await import('./server');
    const { resolve } = await import('node:path');
    const deps = hostDeps();
    expect(deps.registry).toBe(deps.packs.registry);
    const events: import('./contracts').EngineEvent[] = [];
    const s = createEngineServer((e) => events.push(e), deps);
    const fixtures = resolve(__dirname, 'packs/fixtures');
    const fs = await import('node:fs');
    const dirs = fs.readdirSync(fixtures).map((d) => resolve(fixtures, d)).filter((d) => fs.existsSync(resolve(d, 'lfpack.json')));
    s.handle({ t: 'packs', reqId: 'p1', dirs });
    await new Promise<void>((r) => { const t = setInterval(() => { if (events.some((e) => e.t === 'packsResult')) { clearInterval(t); r(); } }, 5); });
    const res = events.find((e) => e.t === 'packsResult') as Extract<import('./contracts').EngineEvent, { t: 'packsResult' }>;
    expect(res.packs[0].id).toBe('core');
    const loaded = res.packs.filter((p) => p.status === 'loaded' && p.id !== 'core');
    expect(loaded.length).toBeGreaterThan(0);
    const packKind = loaded[0].kinds[0];
    expect(res.nodes.some((n) => n.kind === packKind && n.pack === loaded[0].id)).toBe(true);
    s.handle({ t: 'catalogPorts', reqId: 'c1', kind: 'num.add', config: {} });
    expect(events.find((e) => e.t === 'catalogPortsResult')).toMatchObject({ reqId: 'c1', result: { inputs: expect.any(Array) } });
  });
});
