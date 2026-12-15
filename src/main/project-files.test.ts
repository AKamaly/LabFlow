import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newProgram, parseProgram, serializeProgram } from '../shared/model/schema';
import { node } from '../shared/model/test-fixtures';
import type { ProjectDoc } from '../shared/model/types';
import { findDependencies, newProgramInProject, programFileName, removeProgramFromProject, renameProgramInProject } from './project-files';

let dir: string;
let ext: string;
const proj = (programs: string[]): { doc: ProjectDoc; path: string } => ({
  doc: { format: 'labflow.project', version: 1, name: 'Bench', programs, instruments: [] }, path: join(dir, 'bench.lfproj'),
});
async function put(path: string, subPath?: string): Promise<void> {
  const d = newProgram('p');
  if (subPath) d.diagram.nodes.push(node('s1', 'sub', 0, 0, { config: { path: subPath } }));
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, serializeProgram(d));
}

beforeEach(async () => {
  const base = await mkdtemp(join(tmpdir(), 'lf-proj-'));
  dir = join(base, 'project');
  ext = join(base, 'shared');
  await mkdir(dir);
});
afterEach(() => rm(join(dir, '..'), { recursive: true, force: true }));

describe('project files', () => {
  it('programFileName cleans the name and refuses an empty one', () => {
    expect(programFileName(' Ramp: test?.lfp ')).toBe('Ramp test.lfp');
    expect(() => programFileName('///')).toThrow('Type a name');
  });
  it('creates a program and refuses to overwrite', async () => {
    const r = await newProgramInProject(proj([]), 'Ramp');
    expect(r.doc.programs).toEqual(['Ramp.lfp']);
    expect(parseProgram(await readFile(r.programPath, 'utf8')).ok).toBe(true);
    await expect(newProgramInProject(r.doc ? { doc: r.doc, path: join(dir, 'bench.lfproj') } : proj([]), 'Ramp')).rejects.toThrow('already exists');
  });
  it('renames a program and repoints callers on disk, skipping open ones', async () => {
    await put(join(dir, 'calc.lfp'));
    await put(join(dir, 'main.lfp'), 'calc.lfp');
    await put(join(dir, 'open.lfp'), 'calc.lfp');
    const r = await renameProgramInProject(proj(['calc.lfp', 'main.lfp', 'open.lfp']), join(dir, 'calc.lfp'), 'math', [join(dir, 'open.lfp')]);
    expect(r.doc.programs).toEqual(['math.lfp', 'main.lfp', 'open.lfp']);
    expect(r.updated).toEqual([join(dir, 'main.lfp')]);
    const main = parseProgram(await readFile(join(dir, 'main.lfp'), 'utf8'));
    expect(main.ok && main.doc.diagram.nodes[0].config.path).toBe('math.lfp');
    const open = parseProgram(await readFile(join(dir, 'open.lfp'), 'utf8'));
    expect(open.ok && open.doc.diagram.nodes[0].config.path).toBe('calc.lfp');
  });
  it('refuses to rename onto an existing file', async () => {
    await put(join(dir, 'a.lfp'));
    await put(join(dir, 'b.lfp'));
    await expect(renameProgramInProject(proj(['a.lfp', 'b.lfp']), join(dir, 'a.lfp'), 'b')).rejects.toThrow('already exists');
  });
  it('removes from the list only', async () => {
    await put(join(dir, 'a.lfp'));
    expect(removeProgramFromProject(proj(['a.lfp', 'b.lfp']), join(dir, 'a.lfp')).programs).toEqual(['b.lfp']);
    await readFile(join(dir, 'a.lfp'));
  });
  it('lists dependencies outside the project folder, transitively, and flags missing ones', async () => {
    await put(join(dir, 'main.lfp'), '../shared/filter.lfp');
    await put(join(ext, 'filter.lfp'), 'gone.lfp');
    const deps = await findDependencies(proj(['main.lfp']));
    expect(deps).toEqual([{ path: join(ext, 'filter.lfp'), missing: false }, { path: join(ext, 'gone.lfp'), missing: true }]);
  });
});
