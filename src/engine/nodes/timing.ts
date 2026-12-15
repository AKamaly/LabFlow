// Timing nodes. Waits use the run's abort-aware clock, so Abort ends them at once.
import { z } from 'zod';
import type { NodeDef, NodeRegistry } from '../registry';

const wait: NodeDef = {
  kind: 'time.wait', title: 'Wait', category: 'Timing', aliases: ['wait', 'delay', 'sleep', 'pause'], glyph: 'ms',
  inputs: [{ id: 'ms', label: 'milliseconds', type: { k: 'f64' } }],
  outputs: [], effects: 'io',
  doc: 'Pauses this branch for the given number of milliseconds. Other branches keep running, and Abort ends the wait immediately.',
  evaluate: async (i, ctx) => {
    await ctx.clock.sleep(Number(i.ms), ctx.signal);
    return {};
  },
};

const tick: NodeDef = {
  kind: 'time.tick', title: 'Tick Count', category: 'Timing', aliases: ['tick', 'elapsed', 'timer', 'millisecond timer'], glyph: 'tick',
  inputs: [], outputs: [{ id: 'ms', label: 'ms since start', type: { k: 'f64' } }], effects: 'pure',
  doc: 'Gives the milliseconds elapsed since this run started. Use it to timestamp readings or measure how long a step took.',
  evaluate: (_i, ctx) => ({ ms: ctx.clock.now() - ctx.runStartMs }),
};

const now: NodeDef = {
  kind: 'time.now', title: 'Current Time', category: 'Timing', aliases: ['now', 'time', 'date', 'timestamp', 'clock'], glyph: 'now',
  inputs: [], outputs: [{ id: 'ms', label: 'time', type: { k: 'time' } }], effects: 'pure',
  doc: 'Gives the current time as milliseconds since 1 January 1970 UTC.',
  evaluate: (_i, ctx) => ({ ms: ctx.clock.now() }),
};

const pad = (n: number, w: number) => String(n).padStart(w, '0');

const format: NodeDef<{ pattern: string }> = {
  kind: 'time.format', title: 'Format Time', category: 'Timing', aliases: ['format time', 'format date', 'timestamp to text', 'date string'], glyph: 'hh:mm',
  inputs: [{ id: 'ms', label: 'time', type: { k: 'time' } }],
  outputs: [{ id: 'value', label: 'text', type: { k: 'string' } }],
  config: z.object({ pattern: z.string().default('YYYY-MM-DD hh:mm:ss') }), effects: 'pure',
  doc: 'Writes a time as text using a pattern. The tokens are YYYY year, MM month, DD day, hh hour, mm minute, ss second and SSS milliseconds. Other characters pass through. The time is shown in UTC.',
  evaluate: (i, _c, cfg) => {
    const d = new Date(Number(i.ms));
    if (Number.isNaN(d.getTime())) throw new Error('Format Time needs a valid time.');
    const tokens: Record<string, string> = {
      YYYY: pad(d.getUTCFullYear(), 4), MM: pad(d.getUTCMonth() + 1, 2), DD: pad(d.getUTCDate(), 2),
      hh: pad(d.getUTCHours(), 2), mm: pad(d.getUTCMinutes(), 2), ss: pad(d.getUTCSeconds(), 2), SSS: pad(d.getUTCMilliseconds(), 3),
    };
    return { value: cfg.pattern.replace(/YYYY|MM|DD|hh|mm|ss|SSS/g, (t) => tokens[t]) };
  },
};

export function registerTiming(reg: NodeRegistry): void {
  for (const d of [wait, tick, now, format]) reg.register(d);
}
