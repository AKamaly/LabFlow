// Test-only: fake LJM and uldaq libraries in C, built with the system compiler at test time. They export the same
// function names and C signatures the drivers bind, so a test exercises the real path: driver, FfiBinding, the
// native host process, koffi and a loaded dylib. They are fakes: no vendor code, no hardware.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FAKE_LJM = String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <math.h>
static char names[64][64]; static double vals[64]; static int nregs = 0;
static int s_n = 0, s_spr = 0, s_k = 0, s_list[64];
static double *reg(const char *name) {
  for (int i = 0; i < nregs; i++) if (strcmp(names[i], name) == 0) return &vals[i];
  if (nregs == 64) return &vals[63];
  strncpy(names[nregs], name, 63); vals[nregs] = 0;
  if (strcmp(name, "PRODUCT_ID") == 0) vals[nregs] = 7;
  if (strcmp(name, "SERIAL_NUMBER") == 0) vals[nregs] = 470099999;
  if (strncmp(name, "AIN", 3) == 0 && !strstr(name, "_")) vals[nregs] = 0.125 + 0.25 * atoi(name + 3);
  return &vals[nregs++];
}
int LJM_Open(int dt, int ct, const char *id, int *h) {
  if (strcmp(id, "NOPE") == 0) { *h = 0; return 1227; }
  *h = 100 + dt * 10 + ct; return 0;
}
int LJM_eReadNames(int h, int n, const char **nm, double *v, int *ea) {
  if (h < 100) return 1224;
  for (int i = 0; i < n; i++) {
    if (strcmp(nm[i], "AIN13") == 0) { *ea = 26; return 1227; }
    v[i] = *reg(nm[i]);
  }
  return 0;
}
int LJM_eWriteNames(int h, int n, const char **nm, const double *v, int *ea) {
  if (h < 100) return 1224;
  for (int i = 0; i < n; i++) *reg(nm[i]) = v[i];
  return 0;
}
int LJM_NamesToAddresses(int n, const char **nm, int *addr, int *types) {
  for (int i = 0; i < n; i++) {
    if (strncmp(nm[i], "AIN", 3) != 0) return 1294;
    addr[i] = 2 * atoi(nm[i] + 3); types[i] = 3;
  }
  return 0;
}
int LJM_eStreamStart(int h, int spr, int n, const int *list, double *rate) {
  s_n = n; s_spr = spr; s_k = 0;
  for (int i = 0; i < n && i < 64; i++) s_list[i] = list[i];
  *rate = 1e6 / round(1e6 / *rate);
  return 0;
}
int LJM_eStreamRead(int h, double *data, int *db, int *lb) {
  if (s_n == 0) return 1225;
  if (s_spr == 666) { volatile int *p = (int *)0; return *p; }
  if (s_spr == 777) usleep(5000000);
  for (int s = 0; s < s_spr; s++) for (int c = 0; c < s_n; c++) data[s * s_n + c] = s_list[c] * 1000 + s_k + s;
  s_k += s_spr; *db = 1; *lb = 2;
  return 0;
}
int LJM_eStreamStop(int h) { s_n = 0; return 0; }
int LJM_Close(int h) { return h >= 100 ? 0 : 1224; }
void LJM_ErrorToString(int code, char *s) {
  if (code == 1227) strcpy(s, "LJME_DEVICE_NOT_FOUND");
  else snprintf(s, 256, "LJME_FAKE_%d", code);
}
`;

const FAKE_ULDAQ = String.raw`
#include <stdio.h>
#include <string.h>
#include <stdint.h>
typedef struct { char productName[64]; unsigned int productId; int devInterface; char devString[64]; char uniqueId[64]; char reserved[512]; } DaqDeviceDescriptor;
static double *buf = 0; static int lo = 0, nch = 0, spc = 0, running = 0, burst = 1; static long long total = 0;
static unsigned long long ports[64]; static int dirs[64]; static double aout[16]; static int aout_range = 0;
int ulGetDaqDeviceInventory(int ifc, DaqDeviceDescriptor *d, unsigned int *num) {
  if (*num < 2) return 1;
  memset(d, 0, 2 * sizeof(DaqDeviceDescriptor));
  strcpy(d[0].productName, "USB-1208FS-Plus"); d[0].productId = 0xE8; d[0].devInterface = 1; strcpy(d[0].uniqueId, "01A2B3C4");
  strcpy(d[1].productName, "USB-201"); d[1].productId = 0x113; d[1].devInterface = 1; strcpy(d[1].uniqueId, "01FFEE00");
  *num = 2; return 0;
}
long long ulCreateDaqDevice(DaqDeviceDescriptor d) {
  if (d.productId == 0xE8 && strcmp(d.uniqueId, "01A2B3C4") == 0) return 1001;
  if (d.productId == 0x113 && strcmp(d.uniqueId, "01FFEE00") == 0) return 2002;
  return 0;
}
static int ok(long long h) { return h == 1001 || h == 2002; }
int ulConnectDaqDevice(long long h) { return ok(h) ? 0 : 2; }
int ulDisconnectDaqDevice(long long h) { return ok(h) ? 0 : 2; }
int ulReleaseDaqDevice(long long h) { return ok(h) ? 0 : 2; }
int ulAIn(long long h, int ch, int mode, int range, int flags, double *data) {
  if (!ok(h)) return 2;
  if (ch > 7) return 20;
  *data = h == 2002 ? 9.5 : ch + mode / 10.0 + range / 10000.0;
  return 0;
}
int ulAOut(long long h, int ch, int range, int flags, double v) { if (!ok(h)) return 2; aout[ch & 15] = v; aout_range = range; return 0; }
double fake_ul_aout(int ch) { return aout[ch & 15]; }
int fake_ul_aout_range(void) { return aout_range; }
int ulDConfigPort(long long h, int port, int dir) { dirs[port & 63] = dir; return 0; }
int ulDIn(long long h, int port, unsigned long long *data) { if (dirs[port & 63] != 1) return 40; *data = ports[port & 63] ? ports[port & 63] : 0x5A; return 0; }
int ulDOut(long long h, int port, unsigned long long v) { if (dirs[port & 63] != 2) return 41; ports[port & 63] = v; return 0; }
int ulAInScan(long long h, int low, int high, int mode, int range, int samplesPerChan, double *rate, int options, int flags, double *data) {
  if (!ok(h)) return 2;
  buf = data; lo = low; nch = high - low + 1; spc = samplesPerChan; total = 0; running = 1;
  return 0;
}
/* Each status call stands for time passing: the "device" writes burst scans into the kept buffer. */
int ulAInScanStatus(long long h, int *status, void *xfer) {
  if (running) for (int k = 0; k < burst; k++) {
    long long s = total++; int idx = (int)(s % spc);
    for (int c = 0; c < nch; c++) buf[idx * nch + c] = (lo + c) * 1000 + (double)s;
  }
  uint64_t *x = (uint64_t *)xfer; x[0] = (uint64_t)total; x[1] = (uint64_t)(total * nch); x[2] = (uint64_t)(((total - 1) % spc) * nch);
  *status = running; return 0;
}
void fake_ul_burst(int n) { burst = n; }
int ulAInScanStop(long long h) { running = 0; buf = 0; return 0; }
int ulGetErrMsg(int code, char *msg) { snprintf(msg, 512, "Fake UL error %d", code); return 0; }
`;

export interface FakeLibs { ljm: string; uldaq: string }

/** Builds both fakes, or says why not (no C compiler on this machine). */
export function buildFakeDaqLibs(): FakeLibs | { skip: string } {
  // POSIX sources and flags (-fPIC, .so); see buildFixture in src/engine/native/test-fixture.ts.
  if (process.platform === 'win32') return { skip: 'The fake LJM and uldaq libraries are built with a POSIX C toolchain, which Windows does not have.' };
  const ext = process.platform === 'darwin' ? 'dylib' : 'so';
  const dir = mkdtempSync(join(tmpdir(), 'lf-daq-fake-'));
  const out: Partial<FakeLibs> = {};
  for (const [key, src] of [['ljm', FAKE_LJM], ['uldaq', FAKE_ULDAQ]] as const) {
    const c = join(dir, `fake_${key}.c`);
    const lib = join(dir, `libfake_${key}.${ext}`);
    writeFileSync(c, src);
    let built = false;
    for (const cc of [process.env.CC, 'cc', 'clang', 'gcc'].filter(Boolean) as string[]) {
      try {
        execFileSync(cc, ['-shared', '-fPIC', '-O0', '-o', lib, c], { stdio: 'pipe' });
        built = true;
        break;
      } catch {
        /* try the next compiler */
      }
    }
    if (!built) return { skip: 'No C compiler (cc, clang or gcc) is available, so the fake LJM and uldaq libraries were not built.' };
    out[key] = lib;
  }
  return out as FakeLibs;
}
