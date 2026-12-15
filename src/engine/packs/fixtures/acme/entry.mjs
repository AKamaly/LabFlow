// Example LabFlow pack. The default export is a factory: LabFlow calls it with the pack SDK
// (definePack, z), so the pack needs no imports and no copy of zod of its own.
export default function acme(lf) {
  const { definePack, z } = lf;
  return definePack({
    nodes: [
      {
        kind: 'double', // registered as 'acme/double'
        title: 'Double',
        category: 'Math',
        aliases: ['twice', 'x2', 'scale'],
        glyph: 'x2',
        inputs: [{ id: 'x', label: 'x', type: { k: 'f64' } }],
        outputs: [{ id: 'y', label: 'x times factor', type: { k: 'f64' } }],
        config: z.object({ factor: z.number().default(2) }),
        effects: 'pure',
        doc: 'Multiplies a number by the factor setting. The factor is 2 unless you change it, so by default the node doubles its input.',
        evaluate: (inputs, _ctx, config) => ({ y: inputs.x * config.factor }),
      },
      {
        kind: 'sum', // registered as 'acme/sum'; its input count follows the config
        title: 'Sum Of N',
        category: 'Math',
        aliases: ['add many'],
        glyph: 'Σ',
        inputs: (config) => Array.from({ length: config.count }, (_, n) => ({ id: `in${n}`, label: `value ${n + 1}`, type: { k: 'f64' } })),
        outputs: [{ id: 'sum', label: 'sum', type: { k: 'f64' } }],
        config: z.object({ count: z.number().int().min(1).max(16).default(2) }),
        effects: 'pure',
        doc: 'Adds a set number of values. The count setting decides how many inputs the node shows.',
        evaluate: (inputs, _ctx, config) => ({ sum: Array.from({ length: config.count }, (_, n) => Number(inputs[`in${n}`])).reduce((a, b) => a + b, 0) }),
      },
    ],
    controls: [
      {
        kind: 'dial', // registered as 'acme/dial'
        title: 'Dial',
        group: 'Inputs',
        roles: ['control', 'indicator'],
        defaults: { role: 'control', showLabel: true, w: 96, h: 96, type: { k: 'f64' }, value: 0, props: { min: 0, max: 10 } },
        component: 'ui/Dial.js',
      },
    ],
  });
}
