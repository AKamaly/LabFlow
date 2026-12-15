import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devCsp, PROD_CSP } from './csp';

const directive = (csp: string, name: string) => csp.split(';').map((d) => d.trim()).find((d) => d.startsWith(`${name} `)) ?? '';

describe('renderer CSP', () => {
  it('scripts come from the app only: no lfpack:, no inline, no eval', () => {
    expect(directive(PROD_CSP, 'script-src')).toBe("script-src 'self'");
  });

  it('closes object-src, base-uri and form-action, and keeps connect-src none', () => {
    expect(directive(PROD_CSP, 'object-src')).toBe("object-src 'none'");
    expect(directive(PROD_CSP, 'base-uri')).toBe("base-uri 'none'");
    expect(directive(PROD_CSP, 'form-action')).toBe("form-action 'none'");
    expect(directive(PROD_CSP, 'connect-src')).toBe("connect-src 'none'");
  });

  it('the build config uses this policy, and dev only adds hashes, inline styles and the dev websocket', () => {
    expect(readFileSync(join(__dirname, '../../electron.vite.config.ts'), 'utf8')).toMatch(/from '\.\/src\/shared\/csp'/);
    const dev = devCsp(["'sha256-x'"]);
    expect(directive(dev, 'script-src')).toBe("script-src 'self' 'sha256-x'");
    expect(directive(dev, 'object-src')).toBe("object-src 'none'");
  });
});
