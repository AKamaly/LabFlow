import { describe, expect, it } from 'vitest';
import { evalCondition } from './conditions';
import { compileDocs, diagram, errorsOf, F64, frame, I32, item, konst, node, program, runDocs, STR, term, wire } from './test-docs';

const P = '/t/disable.lfp';

/** Out tunnel `v` gives 1 on mac, 2 on windows (whose frame uses a node kind that does not exist), else 3. */
function condDoc() {
  return program('Cond', [item('v', 'indicator', I32, 0)], diagram([
    node('dc', 'disable.cond', { tunnels: [{ id: 'v', dir: 'out' }] }, [
      frame('mac', diagram([konst('one', I32, 1)], [wire('one.value', '@out.tun:v')]), { config: { condition: 'TARGET == "mac"' } }),
      frame('win', diagram([node('broken', 'win.registryRead'), konst('two', I32, 2)], [wire('two.value', '@out.tun:v')]),
        { config: { condition: 'TARGET == "windows" && !DEBUG' } }),
      frame('other', diagram([konst('three', I32, 3)], [wire('three.value', '@out.tun:v')]), { isDefault: true }),
    ]),
    term('v'),
  ], [wire('dc.tun:v', 'v.value')]));
}

describe('disable.cond', () => {
  it('compiles and runs only the frame whose condition matches', async () => {
    const { result, io } = await runDocs(P, { [P]: condDoc() }, { compile: { symbols: { TARGET: 'mac' } } });
    expect(result.status).toBe('ok');
    expect(io.indicator('v')).toBe(1);
  });

  it('the disabled frame\'s broken code does not break the run; the active one does', async () => {
    const { result, io } = await runDocs(P, { [P]: condDoc() }, { compile: { symbols: { TARGET: 'linux' } } });
    expect(result.status).toBe('ok');
    expect(io.indicator('v')).toBe(3);
    const c = compileDocs(P, { [P]: condDoc() }, { symbols: { TARGET: 'windows', DEBUG: false } });
    expect(c.ok).toBe(false);
    expect(!c.ok && c.errors[0].code).toBe('unknown-node');
  });

  it('TARGET defaults to the host platform', async () => {
    if (process.platform === 'win32') {
      // On Windows the default TARGET is 'windows', the frame with the broken code, so the program does not compile.
      const c = compileDocs(P, { [P]: condDoc() });
      expect(!c.ok && c.errors[0].code).toBe('unknown-node');
      return;
    }
    const { io } = await runDocs(P, { [P]: condDoc() });
    expect(io.indicator('v')).toBe(process.platform === 'darwin' ? 1 : 3);
  });

  it('passes in tunnels to the active frame and reports a bad condition', async () => {
    const doc = program('Pass', [item('x', 'control', F64, 4), item('y', 'indicator', F64, 0)], diagram([
      node('dc', 'disable.cond', { tunnels: [{ id: 'x', dir: 'in' }, { id: 'y', dir: 'out' }] }, [
        frame('a', diagram([node('mul', 'num.mul')], [wire('@in.tun:x', 'mul.a'), wire('@in.tun:x', 'mul.b'), wire('mul.value', '@out.tun:y')]),
          { config: { condition: 'MODE == 2' } }),
      ]),
      term('x'), term('y'),
    ], [wire('x.value', 'dc.tun:x'), wire('dc.tun:y', 'y.value')]));
    const { io } = await runDocs(P, { [P]: doc }, { compile: { symbols: { MODE: 2 } } });
    expect(io.indicator('y')).toBe(16);
    expect(errorsOf(compileDocs(P, { [P]: doc }))).toEqual(['Conditional Disable: no frame is active, so tunnel y has no value.']);
    const bad = structuredClone(doc);
    bad.diagram.nodes[0].frames![0].config = { condition: 'MODE == ' };
    expect(errorsOf(compileDocs(P, { [P]: bad }))[0]).toMatch(/^Conditional Disable: the condition of frame 0 cannot be read/);
  });
});

describe('disable.always', () => {
  it('never compiles a disabled frame and runs the enabled one', async () => {
    const doc = program('Always', [item('s', 'indicator', STR, '')], diagram([
      node('da', 'disable.always', { tunnels: [{ id: 's', dir: 'out' }] }, [
        frame('off', diagram([node('sub', 'sub', { path: 'missing.lfp' }), node('x', 'no.such.node')], [wire('x.value', '@out.tun:nope')])),
        frame('on', diagram([konst('k', STR, 'kept')], [wire('k.value', '@out.tun:s')]), { config: { enabled: true } }),
      ]),
      term('s'),
    ], [wire('da.tun:s', 's.value')]));
    const { result, io } = await runDocs(P, { [P]: doc });
    expect(result.status).toBe('ok');
    expect(io.indicator('s')).toBe('kept');
  });
});

describe('conditions', () => {
  it('reads symbols, text, numbers, booleans and logic', () => {
    const s = { TARGET: 'mac', DEBUG: true, LEVEL: 3 };
    expect(evalCondition('TARGET == "mac"', s)).toBe(true);
    expect(evalCondition("TARGET != 'mac'", s)).toBe(false);
    expect(evalCondition('DEBUG == true && LEVEL == 3', s)).toBe(true);
    expect(evalCondition('!(DEBUG) || TARGET == "windows"', s)).toBe(false);
    expect(evalCondition('DEBUG', s)).toBe(true);
    expect(evalCondition('UNDEFINED == "x"', s)).toBe(false);
    expect(evalCondition('UNDEFINED != "x"', s)).toBe(true);
    expect(() => evalCondition('TARGET ==', s)).toThrow('the condition ends too early');
    expect(() => evalCondition('(DEBUG', s)).toThrow('has no matching');
  });
});
