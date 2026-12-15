import { describe, expect, it } from 'vitest';
import { compareVersions, isNewer, isPrerelease, parseVersion } from './version';

describe('update versions (semver order)', () => {
  it('parses release tags with or without v, and rejects other text', () => {
    expect(parseVersion('v1.1.0')).toEqual({ major: 1, minor: 1, patch: 0, pre: [] });
    expect(parseVersion('1.2.3-beta.2+build.7')).toEqual({ major: 1, minor: 2, patch: 3, pre: ['beta', 2] });
    for (const bad of ['1.1', 'v1', '01.1.0', '1.1.0-', 'latest', '']) expect(parseVersion(bad)).toBeNull();
  });

  it('orders by major, minor, patch numerically (not as text)', () => {
    expect(compareVersions('1.10.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('2.0.0', '10.0.0')).toBeLessThan(0);
    expect(compareVersions('v1.1.0', '1.1.0')).toBe(0);
    expect(compareVersions('1.1.0+abc', '1.1.0')).toBe(0);
  });

  it('puts a pre-release before its release, and orders pre-releases by identifier', () => {
    const order = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
    for (let i = 0; i + 1 < order.length; i++) expect(compareVersions(order[i]!, order[i + 1]!), `${order[i]} < ${order[i + 1]}`).toBeLessThan(0);
  });

  it('isNewer is strict and false for text that is not a version', () => {
    expect(isNewer('1.1.0', '0.1.0')).toBe(true);
    expect(isNewer('1.1.0', '1.1.0')).toBe(false);
    expect(isNewer('1.0.9', '1.1.0')).toBe(false);
    expect(isNewer('1.1.0', '1.1.0-beta.1')).toBe(true);
    expect(isNewer('nightly', '1.0.0')).toBe(false);
    expect(isPrerelease('1.2.0-rc.1')).toBe(true);
    expect(isPrerelease('1.2.0')).toBe(false);
  });
});
