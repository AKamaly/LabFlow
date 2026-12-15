// Thin wrapper over the system `git`. Every call goes through execFile with an argument list, never a shell.
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { CommitInfo, FileStatus } from '../shared/git-types';
import { writeAtomic } from './files';

const exec = promisify(execFile);

/**
 * A project folder may come from anywhere, and its .git/config can name commands git runs on
 * its own: core.fsmonitor on status and add, hooks on commit, clean filters on add. LabFlow's Git panel runs none
 * of them. Command-line -c beats every config file, includes too. Filters set in the user's own global config
 * (git-lfs, for one) are left alone; only filters the repo's own config defines are emptied.
 */
const SAFE = ['-c', 'core.fsmonitor=', '-c', `core.hooksPath=${devNull}`];

async function repoFilterOverrides(cwd: string): Promise<string[]> {
  let out = '';
  try {
    out = (await exec('git', [...SAFE, 'config', '--local', '--name-only', '--get-regexp', '^filter\\.'],
      { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } })).stdout;
  } catch {
    return [];   // no repo, or no filter
  }
  const names = new Set(out.split('\n').map((k) => /^filter\.(.+)\.[^.]+$/.exec(k.trim())?.[1]).filter((n): n is string => !!n));
  return [...names].flatMap((n) => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`]);
}

async function git(cwd: string, args: string[], input?: string): Promise<string> {
  try {
    const p = exec('git', [...SAFE, ...(await repoFilterOverrides(cwd)), ...args],
      { cwd, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });
    if (input !== undefined) p.child.stdin?.end(input);
    return (await p).stdout;
  } catch (e) {
    const err = e as { stderr?: string; message: string; code?: string };
    if (err.code === 'ENOENT') throw new Error('Git is not installed on this Mac.');
    throw new Error((err.stderr || err.message).trim());
  }
}

export type { CommitInfo, FileStatus } from '../shared/git-types';

export async function isGitRepo(dir: string): Promise<boolean> {
  try {
    return (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true';
  } catch {
    return false;
  }
}

export async function repoRoot(dir: string): Promise<string> {
  return (await git(dir, ['rev-parse', '--show-toplevel'])).trim();
}

export async function status(dir: string): Promise<FileStatus[]> {
  const out = await git(dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all']);
  const parts = out.split('\0').filter(Boolean);
  const rows: FileStatus[] = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    const x = entry[0];
    const y = entry[1];
    rows.push({ path: entry.slice(3), staged: x === '?' ? '?' : x, unstaged: y === '?' ? '?' : y });
    if (x === 'R' || x === 'C') i++;   // the next field is the old name
  }
  return rows;
}

export async function stage(dir: string, paths: string[]): Promise<void> {
  await git(dir, ['add', '--', ...paths]);
}

export async function unstage(dir: string, paths: string[]): Promise<void> {
  try {
    await git(dir, ['reset', '-q', 'HEAD', '--', ...paths]);
  } catch {
    await git(dir, ['rm', '--cached', '-q', '-r', '--', ...paths]);   // a repo with no commit yet
  }
}

export async function commit(dir: string, message: string): Promise<string> {
  if (!message.trim()) throw new Error('Write a commit message first.');
  await git(dir, ['commit', '-q', '-F', '-'], message);
  return (await git(dir, ['rev-parse', 'HEAD'])).trim();
}

export async function log(dir: string, path?: string, limit = 50): Promise<CommitInfo[]> {
  let out: string;
  try {
    out = await git(dir, ['log', `-n${limit}`, '--format=%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1e', ...(path ? ['--', path] : [])]);
  } catch {
    return [];   // no commits yet
  }
  return out.split('\x1e').map((r) => r.trim()).filter(Boolean).map((r) => {
    const [hash, short, author, date, subject] = r.split('\x1f');
    return { hash, short, author, date, subject };
  });
}

/** A revision showFile takes: a commit id (4 to 64 hex), HEAD or HEAD~n, or ':' for the staged copy. */
export const REVISION = /^(?:[0-9a-f]{4,64}|HEAD(?:~\d{1,4})?|:)$/;

/**
 * The text of a file at a revision (a commit id, or ':' for the staged copy). Null when the file did not exist there.
 * The revision comes from the window, so anything else (an option such as --output) is refused.
 */
export async function showFile(dir: string, rev: string, path: string): Promise<string | null> {
  if (typeof rev !== 'string' || !REVISION.test(rev)) throw new Error(`"${String(rev)}" is not a commit LabFlow can show.`);
  const spec = rev === ':' ? `:${path}` : `${rev}:${path}`;
  try {
    return await git(dir, ['show', '--end-of-options', spec]);
  } catch {
    return null;
  }
}

export const MERGE_ATTRIBUTE = '*.lfp merge=labflow';

/** Project > Set Up Git Merge: the .gitattributes line plus the repo-local driver config. */
export async function setUpMerge(dir: string, cliPath: string): Promise<void> {
  const root = await repoRoot(dir);
  const attrPath = join(root, '.gitattributes');
  let text = '';
  try { text = await readFile(attrPath, 'utf8'); } catch { /* no file yet */ }
  if (!text.split(/\r?\n/).some((l) => l.trim() === MERGE_ATTRIBUTE)) {
    await writeAtomic(attrPath, text + (text === '' || text.endsWith('\n') ? '' : '\n') + MERGE_ATTRIBUTE + '\n');
  }
  await git(root, ['config', '--local', 'merge.labflow.name', 'LabFlow program merge']);
  await git(root, ['config', '--local', 'merge.labflow.driver', `node "${cliPath}" merge-driver %O %A %B`]);
}
