import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyExample, listExamples, loadHelpContent, userExamplesDir } from './help';
import { newProgram, serializeProgram } from '../shared/model/schema';

const repo = resolve(__dirname, '../..');

describe('help (main side)', () => {
  it('loads the ten guides in order, and the node reference', async () => {
    const c = await loadHelpContent(repo);
    expect(c.guides.map((g) => g.title)).toEqual([
      'Getting started', 'Panels', 'Diagrams', 'Structures', 'Debugging', 'Instruments', 'Data files', 'Reports', 'Packs', 'TestFlow Agent',
    ]);
    expect(c.nodes.length).toBeGreaterThan(100);
  });

  it('lists the examples and puts them in the user folder', () => {
    expect(userExamplesDir('/Users/a')).toBe(join('/Users/a', 'Documents', 'LabFlow', 'Examples'));
  });

  it('copies an example, and the subprograms it calls, without overwriting an edited copy', async () => {
    const src = await mkdtemp(join(tmpdir(), 'lf-ex-src-'));
    const dst = await mkdtemp(join(tmpdir(), 'lf-ex-dst-'));
    const main = newProgram('Main');
    main.diagram.nodes.push({ id: 's1', kind: 'sub', x: 0, y: 0, config: { path: 'parts/child.lfp' } });
    await mkdir(join(src, 'parts'));
    await writeFile(join(src, 'main.lfp'), serializeProgram(main));
    await writeFile(join(src, 'parts', 'child.lfp'), serializeProgram(newProgram('Child')));
    await writeFile(join(src, 'index.json'), JSON.stringify([{ path: 'main.lfp', title: 'Main', tags: ['t'], description: 'd' }]));
    expect(await listExamples(src)).toEqual([{ path: 'main.lfp', title: 'Main', tags: ['t'], description: 'd' }]);

    const out = await copyExample(src, dst, 'main.lfp');
    expect(out).toBe(join(dst, 'main.lfp'));
    expect(JSON.parse(await readFile(join(dst, 'parts', 'child.lfp'), 'utf8')).name).toBe('Child');

    await writeFile(out, 'edited by the user');
    await copyExample(src, dst, 'main.lfp');
    expect(await readFile(out, 'utf8')).toBe('edited by the user');
  });

  it('refuses a path outside the examples folder', async () => {
    const src = await mkdtemp(join(tmpdir(), 'lf-ex-src-'));
    await expect(copyExample(src, join(src, 'out'), '../secret.lfp')).rejects.toThrow('outside the examples folder');
  });

  it('copies every shipped example', async () => {
    const dst = await mkdtemp(join(tmpdir(), 'lf-ex-all-'));
    for (const e of await listExamples(join(repo, 'examples'))) {
      expect(await readFile(await copyExample(join(repo, 'examples'), dst, e.path), 'utf8')).toContain('labflow.program');
    }
  });
});
