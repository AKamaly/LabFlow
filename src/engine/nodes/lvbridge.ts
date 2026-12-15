// lv.call: runs a VI on the user's own licensed LabVIEW through the bridge. Its terminals come from the
// bridge's info answer, stored in config.connector at edit time, so the node keeps its ports when the bridge is off.
//
// LabVIEW is a trademark of National Instruments.
import { z } from 'zod';
import { BridgeError, fromWire, getBridge, toWire, type BridgeViInfo } from '../../io/lvbridge';
import { dataTypeSchema } from '../../shared/model/schema';
import { defaultValue, type ErrorValue } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { noErr } from './errflow';

/** error out code for a bridge failure that carries no LabVIEW code of its own. */
export const BRIDGE_ERROR_CODE = 58001;

/** Failures of the link itself. They stop the run; every other bridge failure goes to error out. */
const LINK_FAILURES = new Set(['bad-address', 'unreachable', 'unauthorized', 'protocol', 'no-token', 'closed']);

const portSchema = z.object({ name: z.string().min(1), type: dataTypeSchema, required: z.boolean().default(false) });
const outPortSchema = z.object({ name: z.string().min(1), type: dataTypeSchema });
const configSchema = z.object({
  host: z.string().default(''),
  vi: z.string().default(''),
  connector: z.object({ inputs: z.array(portSchema).default([]), outputs: z.array(outPortSchema).default([]) }).default({ inputs: [], outputs: [] }),
  timeoutMs: z.number().int().min(0).max(86_400_000).default(0),
});
export type LvCallConfig = z.infer<typeof configSchema>;

const E = { k: 'error' } as const;
const termId = (name: string) => `vi:${name}`;

/** The node config for a VI, from the bridge's info answer. The "Run through bridge" quick fix uses this. */
export function lvCallConfigFromInfo(host: string, info: BridgeViInfo, timeoutMs = 0): LvCallConfig {
  return {
    host,
    vi: info.vi,
    connector: {
      inputs: info.inputs.map((p) => ({ name: p.name, type: p.type, required: p.required })),
      outputs: info.outputs.map((p) => ({ name: p.name, type: p.type })),
    },
    timeoutMs,
  };
}

/** Asks the bridge for the VI's connector and gives a fresh config. Edit time only. */
export async function refreshLvCallConfig(host: string, vi: string, signal?: AbortSignal): Promise<LvCallConfig> {
  const client = await getBridge(host, signal);
  return lvCallConfigFromInfo(host, await client.info(vi, { signal }));
}

function defaultsFor(cfg: LvCallConfig): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const p of cfg.connector.outputs) out[termId(p.name)] = defaultValue(p.type);
  return out;
}

const lvCall: NodeDef<LvCallConfig> = {
  kind: 'lv.call',
  title: 'LabVIEW Bridge Call',
  category: 'Program',
  aliases: ['labview', 'bridge', 'call vi', 'run vi', 'lvbridge', 'daqmx', 'remote call'],
  glyph: 'LV',
  inputs: (cfg): PortDef[] => [
    ...cfg.connector.inputs.map((p) => ({ id: termId(p.name), label: p.name, type: p.type, optional: !p.required })),
    { id: 'errorIn', label: 'error in', type: E, optional: true, default: noErr() },
  ],
  outputs: (cfg): PortDef[] => [
    ...cfg.connector.outputs.map((p) => ({ id: termId(p.name), label: p.name, type: p.type })),
    { id: 'errorOut', label: 'error out', type: E },
  ],
  config: configSchema,
  effects: 'instrument',
  doc: 'Runs a VI on a PC that has its own licensed LabVIEW, through the LabFlow bridge, and gives back its outputs. Set the bridge address (LVBRIDGE::host::port) and the VI path on that PC; its terminals are read from the bridge when you set them. Unwired optional terminals keep the VI\'s own defaults. A failure inside the VI or the bridge comes out on error out; a wrong token or a lost connection stops the run. When error in carries an error the VI is not called. The VI may drive real hardware, so treat this node like an instrument write. LabVIEW is a trademark of National Instruments.',
  evaluate: async (i, ctx, cfg) => {
    const errorIn = (i.errorIn as ErrorValue | undefined) ?? noErr();
    if (errorIn.status) return { ...defaultsFor(cfg), errorOut: errorIn };
    if (!cfg.host || !cfg.vi) throw new Error('This bridge call has no bridge address or VI path. Set both in the Inspector.');

    const fail = (e: unknown): Record<string, unknown> => {
      const lvCode = e instanceof BridgeError ? e.lvCode : undefined;
      return { ...defaultsFor(cfg), errorOut: { status: true, code: lvCode ?? BRIDGE_ERROR_CODE, source: `lv.call ${cfg.vi}: ${(e as Error).message}` } };
    };

    const inputs: Record<string, unknown> = {};
    for (const p of cfg.connector.inputs) {
      const v = i[termId(p.name)];
      if (v === undefined) continue;
      try {
        inputs[p.name] = toWire(v, p.type, p.name);
      } catch (e) {
        return fail(e);
      }
    }

    const client = await getBridge(cfg.host, ctx.signal);
    let result;
    try {
      result = await client.call(cfg.vi, inputs, { signal: ctx.signal, timeoutMs: cfg.timeoutMs });
    } catch (e) {
      if (e instanceof BridgeError && !LINK_FAILURES.has(e.code)) return fail(e);
      throw e;
    }

    const out: Record<string, unknown> = {};
    try {
      for (const p of cfg.connector.outputs) out[termId(p.name)] = fromWire(result.outputs?.[p.name], p.type, p.name);
      out.errorOut = fromWire(result.error ?? noErr(), E, 'error out');
    } catch (e) {
      return fail(e);
    }
    return out;
  },
};

export function registerLvBridge(reg: NodeRegistry): void {
  reg.register(lvCall);
}
