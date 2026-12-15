// Every shipped example (examples/, subfolders included) parses, compiles against the full node catalog, and runs
// to completion with the real scheduler. Class files and subprograms are read from disk the way a run gets them.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseClass, registerClassDocs } from '../shared/model/classdoc';
import { parseProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import { compile } from './compile';
import { hostDeps } from './host-deps';
import { run } from './scheduler';
import { memIO } from './test-fixtures';
import { UiEventHub } from './ui-events';

const dir = join(__dirname, '../../examples');
const reg = hostDeps().registry;

function walk(d: string): string[] {
  return readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
}

/** Every program and class file under examples/, keyed by absolute path, as a run's docs map holds them. */
function loadAll(): Record<string, unknown> {
  const docs: Record<string, unknown> = {};
  for (const f of walk(dir)) {
    const text = readFileSync(f, 'utf8');
    if (f.endsWith('.lfp')) {
      const r = parseProgram(text);
      if (!r.ok) throw new Error(`${f}: ${r.error}`);
      docs[f] = r.doc;
    } else if (f.endsWith('.lfclass')) {
      const r = parseClass(text);
      if (!r.ok) throw new Error(`${f}: ${r.error}`);
      docs[f] = r.doc;
    }
  }
  return docs;
}

const docs = loadAll();
registerClassDocs(docs);
const topLevel = readdirSync(dir).filter((x) => x.endsWith('.lfp')).sort();

function compiled(f: string) {
  const path = join(dir, f);
  const c = compile(path, (p) => docs[p] as ProgramDoc | undefined, reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const hub = new UiEventHub(c.graph);
  const io = memIO();
  io.ui = { ...io.ui, events: hub };
  return { path, graph: c.graph, hub, io };
}

describe('examples', () => {
  it('there are event structure, queue and class examples', () => {
    expect(topLevel).toEqual(expect.arrayContaining(['event-structure.lfp', 'queue-producer-consumer.lfp', 'sensor-classes.lfp']));
  });

  for (const f of topLevel) {
    it(`${f} compiles and runs`, async () => {
      // Subprograms (the LDO sweep's set-psu-voltage and read-dmm-vout) and class files come from the docs map,
      // which holds every file under examples/.
      const path = join(dir, f);
      const c = compile(path, (p) => docs[p] as ProgramDoc | undefined, reg);
      expect(c.ok ? [] : c.errors.map((e) => e.message)).toEqual([]);
      const { graph, io } = compiled(f);
      const res = await run(graph, io, `example-${f}`).done;
      expect(res.error?.message ?? '').toBe('');
      expect(res.status).toBe('ok');
    }, 20_000);
  }

  // The new examples produce the values their descriptions promise.
  it.each([
    ['event-structure.lfp', 'ticks', 30],
    ['queue-producer-consumer.lfp', 'total', 22.5],
    ['queue-producer-consumer.lfp', 'got', [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]],
    ['sensor-classes.lfp', 'reading', 2],
    ['sensor-classes.lfp', 'ooff', 1],
    ['sensor-classes.lfp', 'otag', 'TC1'],
    ['functional-global.lfp', 'adds', [7, 9, 11]],
    ['functional-global.lfp', 'final', 11],
    // TDMS, XML and a report graph.
    ['tdms-log.lfp', 'count', 200],
    ['tdms-log.lfp', 'channels', ['Bench']],
    ['tdms-log.lfp', 'err', { status: false, code: 0, source: '' }],
    ['xml-config.lfp', 'high', 3.465],
    ['xml-config.lfp', 'addr', 'GPIB0::22'],
    ['xml-config.lfp', 'names', ['Vout', 'Iq']],
    ['xml-config.lfp', 'xml', '<?xml version="1.0" encoding="UTF-8"?>\n<result serial="SN-0042">\n  <vout>3.301</vout>\n  <pass>true</pass>\n</result>\n'],
    ['report-graph.lfp', 'pass', true],
    ['report-graph.lfp', 'err', { status: false, code: 0, source: '' }],
  ] as [string, string, unknown][])('%s gives %s = %j', async (f, item, expected) => {
    const { path, graph, io } = compiled(f);
    expect((await run(graph, io, `example-${f}-${item}`).done).status).toBe('ok');
    const got = io.indicator(item, path);
    if (typeof expected === 'number') expect(got as number).toBeCloseTo(expected, 12);
    else expect(got).toEqual(expected);
  }, 20_000);

  it('the Stop button ends the event loop before the limit', async () => {
    const { path, graph, hub, io } = compiled('event-structure.lfp');
    const h = run(graph, io, 'example-event-stop');
    await new Promise((r) => setTimeout(r, 350));
    hub.dispatch({ program: path, callPath: '', itemId: 'stop', type: 'valueChange', new: true });
    expect((await h.done).status).toBe('ok');
    const ticks = io.indicator('ticks', path) as number;
    expect(ticks).toBeGreaterThanOrEqual(1);
    expect(ticks).toBeLessThan(30);
  }, 20_000);
});
