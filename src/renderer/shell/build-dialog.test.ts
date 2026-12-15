import { describe, expect, it } from 'vitest';
import { buildProblem, newBuild } from './BuildDialog';

describe('Build dialog rules', () => {
  const project = { format: 'labflow.project' as const, version: 1 as const, name: 'Bench', programs: ['types.lftype', 'main.lfp'], instruments: [] };
  it('a new build names the app after the project and picks its first program', () => {
    expect(newBuild(project)).toEqual({ name: 'Bench', title: 'Bench', main: 'main.lfp', packs: [], version: '1.0.0' });
  });
  it('explains what keeps a build from starting', () => {
    const ok = newBuild(project);
    expect(buildProblem(ok)).toBeNull();
    expect(buildProblem({ ...ok, name: ' ' })).toBe('Give the app a name.');
    expect(buildProblem({ ...ok, name: 'a/b' })).toBe('The name cannot contain / or :.');
    expect(buildProblem({ ...ok, main: '' })).toBe('Choose the main program.');
    expect(buildProblem({ ...ok, version: 'v2' })).toBe('The version must look like 1.0.0.');
  });
});
