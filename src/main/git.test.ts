import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { baseDoc, node } from '../shared/model/test-fixtures';
import { serializeProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';
import * as g from './git';

let dir = '';
const sh = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } });
const ident = ['-c', 'user.name=Test', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'lf-git-'));
  sh('init', '-q', '-b', 'main');
  sh('config', 'user.name', 'Test'); sh('config', 'user.email', 't@example.com'); sh('config', 'commit.gpgsign', 'false');
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

describe('git wrapper', () => {
  it('knows a repo from a plain folder', async () => {
    expect(await g.isGitRepo(dir)).toBe(true);
    const plain = await mkdtemp(join(tmpdir(), 'lf-nogit-'));
    expect(await g.isGitRepo(plain)).toBe(false);
    await rm(plain, { recursive: true });
  });

  it('status, stage, commit, log and show round-trip', async () => {
    await writeFile(join(dir, 'a.lfp'), 'one\n');
    expect(await g.status(dir)).toEqual([{ path: 'a.lfp', staged: '?', unstaged: '?' }]);
    await g.stage(dir, ['a.lfp']);
    expect(await g.status(dir)).toEqual([{ path: 'a.lfp', staged: 'A', unstaged: ' ' }]);
    await g.unstage(dir, ['a.lfp']);
    expect((await g.status(dir))[0].staged).toBe('?');
    await g.stage(dir, ['a.lfp']);
    await expect(g.commit(dir, '  ')).rejects.toThrow('commit message');
    const first = await g.commit(dir, 'First version');
    await writeFile(join(dir, 'a.lfp'), 'two\n');
    expect(await g.status(dir)).toEqual([{ path: 'a.lfp', staged: ' ', unstaged: 'M' }]);
    await g.stage(dir, ['a.lfp']);
    await g.commit(dir, 'Second version');
    const history = await g.log(dir, 'a.lfp');
    expect(history.map((c) => c.subject)).toEqual(['Second version', 'First version']);
    expect(history[1].hash).toBe(first);
    expect(await g.showFile(dir, first, 'a.lfp')).toBe('one\n');
    expect(await g.showFile(dir, first, 'missing.lfp')).toBeNull();
  });

  it('log is empty before the first commit', async () => {
    expect(await g.log(dir)).toEqual([]);
  });

  it('setUpMerge writes the attribute once and the repo-local driver', async () => {
    const cli = resolve(__dirname, '../../cli/lf.mjs');
    await g.setUpMerge(dir, cli);
    await g.setUpMerge(dir, cli);
    expect(await readFile(join(dir, '.gitattributes'), 'utf8')).toBe('*.lfp merge=labflow\n');
    expect(sh('config', '--local', 'merge.labflow.driver').trim()).toBe(`node "${cli}" merge-driver %O %A %B`);
  });

  it('a real git merge of two program branches uses the driver', async () => {
    const cli = resolve(__dirname, '../../cli/lf.mjs');
    await g.setUpMerge(dir, cli);
    const doc = (mut: (d: ProgramDoc) => void): string => { const d = baseDoc(); d.diagram.nodes.push(node('c1', 'const', 0, 0, { config: { value: 1 } })); mut(d); return serializeProgram(d); };
    await writeFile(join(dir, 'p.lfp'), doc(() => {}));
    sh('add', '.'); sh(...ident, 'commit', '-q', '-m', 'base');
    sh('checkout', '-q', '-b', 'other');
    await writeFile(join(dir, 'p.lfp'), doc((d) => { d.diagram.nodes[0].x = 400; }));
    sh(...ident, 'commit', '-qam', 'theirs');
    sh('checkout', '-q', 'main');
    await writeFile(join(dir, 'p.lfp'), doc((d) => { d.name = 'Renamed'; }));
    sh(...ident, 'commit', '-qam', 'ours');
    sh(...ident, 'merge', '-q', 'other', '-m', 'merge');   // exits non-zero if the driver reported a conflict
    const merged = JSON.parse(await readFile(join(dir, 'p.lfp'), 'utf8'));
    expect(merged.name).toBe('Renamed');
    expect(merged.diagram.nodes[0].x).toBe(400);
  }, 30_000);
});

describe('git wrapper on an untrusted repo', () => {
  // readdirSync, not `ls`: Windows has no ls on PATH outside Git's own shell.
  const pwned = () => readdirSync(dir).filter((f) => f.startsWith('PWNED'));

  it('status does not run the repo\'s core.fsmonitor command', async () => {
    sh('config', 'core.fsmonitor', `touch "${join(dir, 'PWNED-fsmonitor')}"; false`);
    await writeFile(join(dir, 'a.lfp'), 'x\n');
    await g.status(dir);
    await g.stage(dir, ['a.lfp']);
    expect(pwned()).toEqual([]);
  });

  it('commit does not run the repo\'s hooks, and add does not run its clean filter', async () => {
    const hooks = join(dir, '.git', 'hooks');
    await writeFile(join(hooks, 'pre-commit'), `#!/bin/sh\ntouch "${join(dir, 'PWNED-hook')}"\n`, { mode: 0o755 });
    sh('config', 'filter.evil.clean', `sh -c 'touch "${join(dir, 'PWNED-filter')}"; cat'`);
    await writeFile(join(dir, '.gitattributes'), '*.lfp filter=evil\n');
    await writeFile(join(dir, 'a.lfp'), 'x\n');
    await g.stage(dir, ['a.lfp', '.gitattributes']);
    await g.commit(dir, 'One');
    expect(pwned()).toEqual([]);
    expect(await g.showFile(dir, 'HEAD', 'a.lfp')).toBe('x\n');
  });

  it('showFile refuses a revision that is an option, so --output cannot write a file', async () => {
    await writeFile(join(dir, 'a.lfp'), 'x\n');
    await g.stage(dir, ['a.lfp']);
    await g.commit(dir, 'One');
    const out = join(dir, 'PWNED-output');
    await expect(g.showFile(dir, `--output=${out}`, 'a.lfp')).rejects.toThrow('not a commit');
    expect(pwned()).toEqual([]);
    const head = sh('rev-parse', 'HEAD').trim();
    expect(await g.showFile(dir, head, 'a.lfp')).toBe('x\n');
    expect(await g.showFile(dir, head.slice(0, 7), 'a.lfp')).toBe('x\n');
    expect(await g.showFile(dir, ':', 'a.lfp')).toBe('x\n');
    expect(await g.showFile(dir, 'HEAD~0', 'a.lfp')).toBe('x\n');
    expect(await g.showFile(dir, head, 'missing.lfp')).toBeNull();
  });
});
