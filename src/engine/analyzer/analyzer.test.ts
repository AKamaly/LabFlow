import { describe, expect, it } from 'vitest';
import type { ProgramDoc, ProjectDoc } from '../../shared/model/types';
import { testRegistry } from '../nodes/test-helpers';
import { BOOL, F64, I32, STR, ProgramBuilder } from '../test-fixtures';
import { analyze, RULES, type Finding } from './run';

const reg = testRegistry();
const ERR = { k: 'error' } as const;

function project(programs: string[], instruments: ProjectDoc['instruments'] = []): ProjectDoc {
  return { format: 'labflow.project', version: 1, name: 'P', programs, instruments };
}

function check(rule: string, build: (b: ProgramBuilder) => void, instruments: ProjectDoc['instruments'] = [], describe_ = true): Finding[] {
  const b = new ProgramBuilder('Fixture');
  if (describe_) b.doc.description = 'A fixture.';
  build(b);
  return analyze(project(['f.lfp'], instruments), { 'f.lfp': b.doc }, reg).filter((f) => f.rule === rule);
}

const noop = (): void => {};
const only = (fs: Finding[], rule: string, severity: Finding['severity']): void => {
  expect(fs).toHaveLength(1);
  expect(fs[0]).toMatchObject({ rule, severity, program: 'f.lfp' });
  expect(fs[0].message).not.toContain('\u2014');
};

describe('analyzer rules, one fixture each', () => {
  it('error-out-unwired', () => {
    const fs = check('error-out-unwired', (b) => {
      b.const('p', { k: 'path' }, 'a.txt').const('t', STR, 'hi').node('w', 'file.writeText').wire('p.value', 'w.path').wire('t.value', 'w.text');
    });
    only(fs, 'error-out-unwired', 'warning');
    expect(fs[0]).toMatchObject({ nodeId: 'w', frame: '' });
  });

  it('unused-node', () => {
    const fs = check('unused-node', (b) => {
      b.const('a', F64, 1).const('c', F64, 2).node('add', 'num.add').wire('a.value', 'add.a').wire('c.value', 'add.b');
    });
    only(fs, 'unused-node', 'warning');
    expect(fs[0].nodeId).toBe('add');
  });

  it('unused-control', () => {
    const fs = check('unused-control', (b) => { b.control('x', F64, 1); });
    only(fs, 'unused-control', 'warning');
    expect(fs[0].nodeId).toBe('x');
  });

  it('while-never-stops', () => {
    const fs = check('while-never-stops', (b) => {
      b.struct('L', 'loop.while', { tunnels: [], shifts: [] }, [(f) => f.const('no', BOOL, false).const('ms', F64, 10).node('w', 'time.wait')
        .wire('ms.value', 'w.ms').wire('no.value', '@out.stop')]);
    });
    only(fs, 'while-never-stops', 'error');
    expect(fs[0].nodeId).toBe('L');
  });

  it('busy-loop', () => {
    const fs = check('busy-loop', (b) => {
      b.control('go', BOOL, true);
      b.d.nodes = b.d.nodes.filter((n) => n.id !== 'go');
      b.struct('L', 'loop.while', { tunnels: [], shifts: [] }, [(f) => f.node('go', 'terminal', { item: 'go' }).wire('go.value', '@out.stop')]);
    });
    only(fs, 'busy-loop', 'warning');
    expect(fs[0].nodeId).toBe('L');
  });

  it('parallel-write', () => {
    const fs = check('parallel-write', (b) => {
      b.indicator('out', F64).node('out2', 'terminal', { item: 'out' }).const('a', F64, 1).const('c', F64, 2)
        .wire('a.value', 'out.value').wire('c.value', 'out2.value');
    });
    only(fs, 'parallel-write', 'error');
    expect(fs[0].message).toContain('"out"');
  });

  it('parallel-write is quiet with a single writer', () => {
    const fs = check('parallel-write', (b) => {
      b.control('x', F64, 1).indicator('out', F64);
    });
    expect(fs).toEqual([]);
  });

  it('instrument-not-closed', () => {
    const fs = check('instrument-not-closed', (b) => { b.const('r', STR, 'SIM::DMM').node('o', 'instr.open').wire('r.value', 'o.resource'); });
    only(fs, 'instrument-not-closed', 'warning');
    expect(fs[0].nodeId).toBe('o');
  });

  it('report-not-saved', () => {
    const fs = check('report-not-saved', (b) => { b.node('r', 'rpt.new'); });
    only(fs, 'report-not-saved', 'warning');
  });

  it('hardcoded-resource', () => {
    const fs = check('hardcoded-resource', (b) => { b.const('r', STR, 'SIM::DMM').node('o', 'instr.open').wire('r.value', 'o.resource'); },
      [{ alias: 'dmm', resource: 'SIM::DMM' }]);
    only(fs, 'hardcoded-resource', 'info');
    expect(fs[0].message).toContain('"dmm"');
    expect(check('hardcoded-resource', (b) => { b.const('r', STR, 'SIM::DMM'); })).toEqual([]);
  });

  it('deep-nesting, only the fifth level', () => {
    const level = (n: number) => (f: ProgramBuilder): void => {
      if (n <= 5) f.struct(`s${n}`, 'loop.for', { tunnels: [], shifts: [] }, [level(n + 1) as never]);
    };
    const fs = check('deep-nesting', (b) => { level(1)(b); });
    only(fs, 'deep-nesting', 'warning');
    expect(fs[0]).toMatchObject({ nodeId: 's5', frame: 's1/f0/s2/f0/s3/f0/s4/f0' });
    const four = check('deep-nesting', (b) => { const l4 = (n: number) => (f: ProgramBuilder): void => { if (n <= 4) f.struct(`s${n}`, 'loop.for', {}, [l4(n + 1) as never]); }; l4(1)(b); });
    expect(four).toEqual([]);
  });

  it('large-diagram, over 200 nodes in one frame', () => {
    const many = (n: number) => (b: ProgramBuilder): void => { for (let i = 0; i < n; i++) b.const(`c${i}`, F64, i); };
    only(check('large-diagram', many(201)), 'large-diagram', 'warning');
    expect(check('large-diagram', many(200))).toEqual([]);
  });

  it('missing-description', () => {
    only(check('missing-description', noop, [], false), 'missing-description', 'info');
    expect(check('missing-description', noop)).toEqual([]);
  });

  it('default-icon, only for programs with a connector', () => {
    const fs = check('default-icon', (b) => { b.control('a', F64).connector(['a'], []); });
    only(fs, 'default-icon', 'info');
    expect(check('default-icon', noop)).toEqual([]);
    expect(check('default-icon', (b) => { b.control('a', F64).connector(['a'], []); b.doc.icon = { text: 'Mine', glyph: 'gear' }; })).toEqual([]);
  });

  it('case-missing-default-risk', () => {
    const fs = check('case-missing-default-risk', (b) => {
      b.const('sel', I32, 1).struct('C', 'case', { tunnels: [], shifts: [] },
        [(f) => f.const('k', F64, 1), noop as never], [{ match: ['1'] }, { isDefault: true }]).wire('sel.value', 'C.select');
    });
    only(fs, 'case-missing-default-risk', 'warning');
    const filled = check('case-missing-default-risk', (b) => {
      b.const('sel', I32, 1).struct('C', 'case', {}, [(f) => f.const('k', F64, 1), (f) => f.const('k', F64, 2)], [{ match: ['1'] }, { isDefault: true }]);
    });
    expect(filled).toEqual([]);
  });

  it('unreachable-frame', () => {
    const fs = check('unreachable-frame', (b) => {
      b.const('sel', I32, 1).struct('C', 'case', {}, [(f) => f.const('k', F64, 1), (f) => f.const('k', F64, 2), (f) => f.const('k', F64, 3)],
        [{ match: ['1'] }, { match: ['1'] }, { isDefault: true }]);
    });
    only(fs, 'unreachable-frame', 'warning');
    expect(fs[0].message).toContain('Frame 2');
  });
});

function clean(): ProgramDoc {
  const b = new ProgramBuilder('Clean');
  b.doc.description = 'Adds one to a reading, checks the instrument, and writes a report.';
  b.doc.icon = { text: 'Clean', glyph: 'gear' };
  b.control('a', F64, 1).indicator('sum', F64).indicator('err', ERR, { kind: 'errorBox' }).indicator('rerr', ERR, { kind: 'errorBox' });
  b.const('c', F64, 1).node('add', 'num.add').wire('a.value', 'add.a').wire('c.value', 'add.b').wire('add.value', 'sum.value');
  b.const('res', STR, 'SIM::DMM').node('open', 'instr.open').node('close', 'instr.close')
    .wire('res.value', 'open.resource').wire('open.session', 'close.session').wire('open.errOut', 'close.errIn').wire('close.errOut', 'err.value');
  b.const('title', STR, 'Run').const('path', { k: 'path' }, 'r.html').node('rn', 'rpt.new').node('rs', 'rpt.save')
    .wire('title.value', 'rn.title').wire('rn.report', 'rs.report').wire('path.value', 'rs.path').wire('rn.errOut', 'rs.errIn').wire('rs.errOut', 'rerr.value');
  b.struct('L', 'loop.while', { tunnels: [], shifts: [] }, [(f) => f.const('five', F64, 5).const('ms', F64, 10).node('g', 'cmp.ge').node('w', 'time.wait')
    .wire('@in.i', 'g.x').wire('five.value', 'g.y').wire('g.value', '@out.stop').wire('ms.value', 'w.ms')]);
  b.connector(['a'], ['sum']);
  return b.doc;
}

describe('analyze', () => {
  it('a clean example has zero findings', () => {
    expect(analyze(project(['c.lfp']), { 'c.lfp': clean() }, reg)).toEqual([]);
  });

  it('every rule id from the brief exists, once', () => {
    expect(RULES.map((r) => r.id).sort()).toEqual([
      'busy-loop', 'case-missing-default-risk', 'deep-nesting', 'default-icon', 'error-out-unwired', 'hardcoded-resource', 'instrument-not-closed',
      'large-diagram', 'missing-description', 'parallel-write', 'report-not-saved', 'unreachable-frame', 'unused-control', 'unused-node',
      'while-never-stops']);
  });

  it('finds programs by listed path, relative or absolute, and skips unloaded ones', () => {
    const b = new ProgramBuilder('X');
    const fs = analyze(project(['sub/x.lfp', 'missing.lfp']), { '/proj/sub/x.lfp': b.doc }, reg);
    expect(fs.map((f) => f.program)).toEqual(['sub/x.lfp']);
    expect(fs[0].rule).toBe('missing-description');
  });
});
