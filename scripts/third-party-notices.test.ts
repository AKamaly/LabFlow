// THIRD-PARTY-NOTICES.md lists the shipped (production) packages and their licences.
import fs from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: a plain .mjs script without types
import { collectPackages, renderNotices } from './third-party-notices.mjs';

type Pkg = { name: string; version: string; license: string; installed: boolean; text: string };
const ROOT = join(__dirname, '..');

describe('third-party notices', () => {
  const pkgs = collectPackages(ROOT) as Pkg[];
  const names = new Set(pkgs.map((p) => p.name));

  it('lists the production dependencies and leaves out the dev tools', () => {
    for (const n of ['electron-updater', 'react', '@xyflow/react', 'zod']) expect(names.has(n), n).toBe(true);
    for (const n of ['vitest', 'electron', 'electron-builder', 'typescript', '@playwright/test']) expect(names.has(n), n).toBe(false);
  });

  it('states each package\'s licence as the package gives it, and every package has a licence entry', () => {
    const react = pkgs.find((p) => p.name === 'react')!;
    expect(react.license).toBe(JSON.parse(fs.readFileSync(join(ROOT, 'node_modules/react/package.json'), 'utf8')).license);
    expect(pkgs.every((p) => p.license.length > 0)).toBe(true);
    const md = renderNotices(pkgs, '1.1.0') as string;
    expect(md).toContain(`| [react](`);
    expect(md).toContain('| [react]');
    expect(md).not.toContain(String.fromCharCode(0x2014));
  });

  it('is committed, ships in the app and names this version', () => {
    const md = fs.readFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), 'utf8');
    const { version } = JSON.parse(fs.readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(md).toContain(`LabFlow ${version} is MIT-licensed`);
    expect(md).toContain('| [react](');
  });
});
