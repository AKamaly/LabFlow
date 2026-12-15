// Instrument driver files (.lfdriver.json): what a class node sends to one instrument family.
// A driver names its class, an *IDN? pattern, and one entry per class operation. Each operation writes
// zero or more command lines and may ask one query whose reply is parsed. `{{param}}` placeholders are
// filled from the class node's inputs; a write line whose placeholder has no value is left out.
import { z } from 'zod';

export const DRIVER_CLASSES = ['dmm', 'psu', 'scope', 'fgen', 'eload'] as const;
export type DriverClass = (typeof DRIVER_CLASSES)[number];

export const PARSE_KINDS = ['number', 'csvNumbers', 'ieee488Block', 'text'] as const;
export type ParseKind = (typeof PARSE_KINDS)[number];

export const DMM_FUNCTIONS = ['vdc', 'vac', 'idc', 'iac', 'res2w', 'res4w', 'freq'] as const;
export type DmmFunction = (typeof DMM_FUNCTIONS)[number];
export const DMM_UNITS: Record<DmmFunction, string> = { vdc: 'V', vac: 'V', idc: 'A', iac: 'A', res2w: 'Ω', res4w: 'Ω', freq: 'Hz' };

export const FGEN_SHAPES = ['sine', 'square', 'ramp', 'pulse', 'noise', 'dc'] as const;
export const SCOPE_COUPLINGS = ['dc', 'ac', 'gnd'] as const;
export const ELOAD_MODES = ['cc', 'cv', 'cr', 'cp'] as const;

/**
 * Every operation a class knows, with the parameters its templates may use. `required` operations must be
 * present for a driver to be useful; the rest are optional refinements.
 */
export const CLASS_OPS: Record<DriverClass, { ops: Record<string, string[]>; required: string[][] }> = {
  dmm: {
    ops: {
      ...Object.fromEntries(DMM_FUNCTIONS.flatMap((f) => [[`configure.${f}`, ['range', 'nplc']], [`configure.${f}.auto`, ['nplc']]])),
      read: [],
    },
    // read, and at least one way to configure.
    required: [['read'], DMM_FUNCTIONS.flatMap((f) => [`configure.${f}`, `configure.${f}.auto`])],
  },
  psu: {
    ops: { set: ['channel', 'volts', 'amps'], 'output.on': ['channel'], 'output.off': ['channel'], 'measure.volts': ['channel'], 'measure.amps': ['channel'] },
    required: [['set'], ['output.on'], ['output.off']],
  },
  scope: {
    ops: { configure: ['channel', 'vdiv', 'coupling', 'timebase', 'trigger'], acquire: ['channel'], 'acquire.dt': ['channel'] },
    required: [['acquire']],
  },
  fgen: {
    ops: { set: ['channel', 'shape', 'frequency', 'amplitude', 'offset'], 'output.on': ['channel'], 'output.off': ['channel'] },
    required: [['set'], ['output.on'], ['output.off']],
  },
  eload: {
    ops: {
      ...Object.fromEntries(ELOAD_MODES.map((m) => [`set.${m}`, ['value']])),
      'input.on': [], 'input.off': [], 'measure.volts': [], 'measure.amps': [],
    },
    required: [ELOAD_MODES.map((m) => `set.${m}`), ['input.on'], ['input.off']],
  },
};

const validRegex = (s: string) => {
  try {
    new RegExp(s, 'i');
    return true;
  } catch {
    return false;
  }
};

export const DriverOpSchema = z.object({
  write: z.array(z.string()).optional(),
  query: z.string().optional(),
  parse: z.enum(PARSE_KINDS).optional(),
  scale: z.number().optional(),
  /** Translates a parameter's value before it is placed, e.g. { shape: { sine: 'SIN' } }. */
  map: z.record(z.string(), z.record(z.string(), z.string())).optional(),
}).strict().refine((o) => (o.write?.length ?? 0) > 0 || o.query !== undefined, { message: 'An operation needs a write list or a query.' });

export const DriverSchema = z.object({
  format: z.literal('labflow.driver'),
  version: z.literal(1),
  class: z.enum(DRIVER_CLASSES),
  /** Shown to the user, e.g. "UNI-T UT8805E". */
  name: z.string().optional(),
  /** Where the driver came from, e.g. the TestFlow catalog document id. */
  source: z.string().optional(),
  /** A catch-all driver, tried only after every specific driver of its class. */
  fallback: z.boolean().optional(),
  match: z.object({ idn: z.string().refine(validRegex, { message: 'match.idn is not a valid regular expression.' }) }).strict(),
  ops: z.record(z.string(), DriverOpSchema),
}).strict();

export type DriverOp = z.infer<typeof DriverOpSchema>;
export type Driver = z.infer<typeof DriverSchema>;

/** Validates a parsed driver file, including that every operation belongs to its class. */
export function parseDriver(data: unknown, label = 'driver'): Driver | { error: string } {
  const r = DriverSchema.safeParse(data);
  if (!r.success) {
    const i = r.error.issues[0];
    return { error: `${label}: ${i.path.length ? `${i.path.join('.')}: ` : ''}${i.message}` };
  }
  const d = r.data;
  const known = CLASS_OPS[d.class];
  for (const name of Object.keys(d.ops)) {
    if (!(name in known.ops)) return { error: `${label}: "${name}" is not a ${d.class} operation. Use one of ${Object.keys(known.ops).join(', ')}.` };
  }
  for (const group of known.required) {
    if (!group.some((n) => n in d.ops)) return { error: `${label}: a ${d.class} driver needs ${group.length === 1 ? `the "${group[0]}" operation` : `one of ${group.join(', ')}`}.` };
  }
  return d;
}
