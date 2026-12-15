// Test-only: compiles a tiny C library with the system compiler, for the native host tests.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SOURCE = `
#include <stdint.h>
#include <unistd.h>
int32_t lf_add(int32_t a, int32_t b) { return a + b; }
uint32_t lf_umax(void) { return 4294967295u; }
double lf_scale(double x, float k) { return x * k; }
void lf_out(int32_t *io, double *out) { *io = *io + 41; *out = 2.5; }
int32_t lf_fill(uint8_t *buf, int32_t n) { for (int32_t i = 0; i < n; i++) buf[i] = (uint8_t)(buf[i] + i + 1); return n; }
int64_t lf_big(int64_t x) { return x * 2; }
const char *lf_hello(void) { return "hello"; }
static int32_t lf_cell = 5;
void *lf_ptr(void) { return &lf_cell; }
int32_t lf_deref(int32_t *p) { return *p; }
int32_t lf_sleep(int32_t ms) { usleep((useconds_t)ms * 1000); return ms; }
double lf_inf(int32_t sign) { return sign < 0 ? -1.0 / 0.0 : sign > 0 ? 1.0 / 0.0 : 0.0 / 0.0; }
int32_t lf_crash(void) { volatile int32_t *p = (int32_t *)0; return *p; }
`;

export interface Fixture { lib: string }

/** The compiled fixture library, or a reason it could not be built (no C compiler on this machine). */
export function buildFixture(): Fixture | { skip: string } {
  // The source and flags are POSIX (unistd.h, usleep, -fPIC); a Windows runner's compilers (MSVC clang, MinGW gcc) are
  // not a toolchain this was written for. On Windows the libc tests still drive koffi and the native host (msvcrt).
  if (process.platform === 'win32') return { skip: 'The native fixture library is built with a POSIX C toolchain, which Windows does not have.' };
  const ext = process.platform === 'darwin' ? 'dylib' : 'so';
  const dir = mkdtempSync(join(tmpdir(), 'lf-native-'));
  const src = join(dir, 'fixture.c');
  const lib = join(dir, `liblffixture.${ext}`);
  writeFileSync(src, SOURCE);
  for (const cc of [process.env.CC, 'cc', 'clang', 'gcc'].filter(Boolean) as string[]) {
    try {
      execFileSync(cc, ['-shared', '-fPIC', '-O0', '-o', lib, src], { stdio: 'pipe' });
      return { lib };
    } catch {
      /* try the next compiler */
    }
  }
  return { skip: 'No C compiler (cc, clang or gcc) is available, so the native fixture library was not built.' };
}

/** The C library name koffi can load on this platform. */
export const LIBC = process.platform === 'darwin' ? '/usr/lib/libSystem.B.dylib' : 'libc';
