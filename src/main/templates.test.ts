import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compile } from '../engine/compile';
import { hostDeps } from '../engine/host-deps';
import { run } from '../engine/scheduler';
import { memIO } from '../engine/test-fixtures';
import { parseProgram, parseProject } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import { templateSources } from './template-sources';
import { builtInTemplatesDir, instantiateTemplate, listTemplates } from './templates';

const appRoot = resolve(__dirname, '../..');
const root = builtInTemplatesDir(appRoot);
const deps = hostDeps();
const tmp = mkdtempSync(join(tmpdir(), 'lf-templates-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** Queues need the engine at run time, so templates that use them can only be compiled. */
const hasQueues = !!deps.registry.get('q.create');

async function runProject(projectPath: string) {
  const project = parseProject(readFileSync(projectPath, 'utf8'));
  if (!project.ok) throw new Error(project.error);
  const dir = dirname(projectPath);
  const docs: Record<string, ProgramDoc> = {};
  for (const rel of project.doc.programs) {
    const p = parseProgram(readFileSync(join(dir, rel), 'utf8'));
    if (!p.ok) throw new Error(`${rel}: ${p.error}`);
    docs[join(dir, rel)] = p.doc;
  }
  const rootPath = join(dir, project.doc.programs[0]);
  const c = compile(rootPath, (p) => docs[p], deps.registry);
  const aliases = Object.fromEntries(project.doc.instruments.map((i) => [i.alias, i.resource]));
  return { c, docs, rootPath, aliases, project: project.doc };
}

describe('templates', () => {
  it('the files on disk match template-sources.ts (run node scripts/make-templates.mjs after a change)', () => {
    for (const [folder, files] of Object.entries(templateSources())) {
      expect(readdirSync(join(root, folder)).sort()).toEqual(Object.keys(files).sort());
      for (const [name, text] of Object.entries(files)) expect(readFileSync(join(root, folder, name), 'utf8')).toBe(text);
    }
  });

  it('lists the three templates with their parameters', async () => {
    const list = await listTemplates(root);
    expect(list.map((t) => t.name)).toEqual(['Message handler', 'State machine', 'Workers']);
    expect(list.every((t) => t.params[0].key === 'name')).toBe(true);
  });

  it('replaces {{key}} in file names, program names and labels, and refuses a non-empty folder', async () => {
    const target = join(tmp, 'Bench A');
    const proj = await instantiateTemplate(join(root, 'state-machine.lftpl'), target, { name: 'Bench "A"' });
    expect(proj).toBe(join(target, 'Bench A.lfproj'));
    const { project, docs } = await runProject(proj);
    expect(project.name).toBe('Bench "A"');
    expect(Object.values(docs)[0].name).toBe('Bench "A"');
    expect(readdirSync(target)).not.toContain('template.json');
    await expect(instantiateTemplate(join(root, 'state-machine.lftpl'), target, {})).rejects.toThrow('is not empty');
  });

  for (const id of ['state-machine', 'message-handler', 'worker']) {
    it(`each template instantiates, compiles and runs to ok with SIM instruments: ${id}`, async () => {
      const proj = await instantiateTemplate(join(root, `${id}.lftpl`), join(tmp, id), {});
      const { c, aliases } = await runProject(proj);
      const needsQueues = id !== 'state-machine';
      if (needsQueues && !hasQueues) {
        // Only the queue nodes are missing; everything else compiles.
        expect(c.ok).toBe(false);
        expect(!c.ok && c.errors.every((e) => e.code === 'unknown-node' && /"q\./.test(e.message))).toBe(true);
        return;
      }
      if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
      const io = memIO();
      const pool = deps.sessions(aliases);
      io.sessions = pool;
      const result = await run(c.graph, io, `tpl-${id}`).done;
      await pool.closeAll();
      expect(result).toMatchObject({ status: 'ok' });
      if (id === 'state-machine') {
        expect(io.indicator('reading') as number).toBeCloseTo(3.3, 1);
        expect(io.indicator('state')).toBe(3);   // Stop
      }
      if (id === 'message-handler') {
        expect(io.indicator('reading') as number).toBeCloseTo(3.3, 1);
        expect(io.indicator('handled')).toBe(4);
      }
      if (id === 'worker') {
        const results = io.indicator('results') as number[];
        expect(results).toHaveLength(3);
        results.forEach((v, k) => expect(v).toBeCloseTo(3.3 * (k + 1), 0));
      }
    }, 20_000);
  }
});
