// Test-only: a fake NI-DAQmx library in C, built with the system compiler at test time. It exports the same function
// names and C signatures as the public DAQmx API that the driver binds, so a test exercises the real path: driver,
// FfiBinding, the native host process, koffi and a loaded library. It is a fake: no NI code, no hardware.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FAKE_DAQMX = String.raw`
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <unistd.h>
#include <math.h>
typedef void *TaskHandle;
typedef struct { int used, cleared, started; unsigned chans, lines; double rate; } T;
static T tasks[16];
static char lasterr[1024];
static double last_ao[64]; static int last_do[64]; static int last_do_n = 0;
static T *get(TaskHandle h) {
  long i = (long)h - 1000;
  if (i < 0 || i >= 16 || !tasks[i].used || tasks[i].cleared) return 0;
  return &tasks[i];
}
static int fail(int code, const char *text) { snprintf(lasterr, sizeof lasterr, "%s", text); return code; }
static unsigned count_chans(const char *s) {
  unsigned n = 0; char buf[256]; strncpy(buf, s, 255); buf[255] = 0;
  for (char *p = strtok(buf, ","); p; p = strtok(0, ",")) {
    char *c = strrchr(p, ':');
    if (c) { char *q = c; while (q > p && q[-1] >= '0' && q[-1] <= '9') q--; n += abs(atoi(c + 1) - atoi(q)) + 1; }
    else n++;
  }
  return n;
}
int32_t DAQmxCreateTask(const char *name, TaskHandle *h) {
  if (strcmp(name, "dup") == 0) return fail(-200089, "The task name is already in use (fake).");
  for (int i = 0; i < 16; i++) if (!tasks[i].used) { memset(&tasks[i], 0, sizeof(T)); tasks[i].used = 1; tasks[i].lines = 1; *h = (TaskHandle)(long)(1000 + i); return 0; }
  return fail(-50103, "No free task slot (fake).");
}
static int addchan(TaskHandle h, const char *names, int lines_all) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  if (strstr(names, "Dev9")) return fail(-200220, "Device identifier is invalid.\nDevice Identifier: Dev9\n\nStatus Code: -200220");
  unsigned n = count_chans(names);
  if (lines_all) { t->chans += 1; t->lines = n; } else t->chans += n;
  return 0;
}
int32_t DAQmxCreateAIVoltageChan(TaskHandle h, const char *pc, const char *nm, int32_t term, double mn, double mx, int32_t units, const char *cs) {
  if (term != -1 && term != 10083 && term != 10078 && term != 10106 && term != 12529) return fail(-200077, "Bad terminal config (fake).");
  if (units != 10348) return fail(-200077, "Bad units (fake).");
  if (mn >= mx) return fail(-200077, "Min must be below max (fake).");
  return addchan(h, pc, 0);
}
int32_t DAQmxCreateAOVoltageChan(TaskHandle h, const char *pc, const char *nm, double mn, double mx, int32_t units, const char *cs) { return addchan(h, pc, 0); }
int32_t DAQmxCreateDIChan(TaskHandle h, const char *l, const char *nm, int32_t g) { return addchan(h, l, g == 1); }
int32_t DAQmxCreateDOChan(TaskHandle h, const char *l, const char *nm, int32_t g) { return addchan(h, l, g == 1); }
int32_t DAQmxCreateCICountEdgesChan(TaskHandle h, const char *c, const char *nm, int32_t edge, uint32_t init, int32_t dir) {
  if (edge != 10280 && edge != 10171) return fail(-200077, "Bad edge (fake).");
  return addchan(h, c, 0);
}
int32_t DAQmxCfgSampClkTiming(TaskHandle h, const char *src, double rate, int32_t edge, int32_t mode, uint64_t n) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  if (mode != 10178 && mode != 10123) return fail(-200077, "Bad sample mode (fake).");
  t->rate = 1e6 / round(1e6 / rate); return 0;
}
int32_t DAQmxGetSampClkRate(TaskHandle h, double *d) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); if (t->rate == 0) return fail(-200452, "No sample clock (fake)."); *d = t->rate; return 0; }
int32_t DAQmxGetTaskNumChans(TaskHandle h, uint32_t *d) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); *d = t->chans; return 0; }
int32_t DAQmxGetReadDigitalLinesBytesPerChan(TaskHandle h, uint32_t *d) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); *d = t->lines; return 0; }
int32_t DAQmxGetWriteDigitalLinesBytesPerChan(TaskHandle h, uint32_t *d) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); *d = t->lines; return 0; }
int32_t DAQmxStartTask(TaskHandle h) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); t->started = 1; return 0; }
int32_t DAQmxStopTask(TaskHandle h) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); t->started = 0; return 0; }
int32_t DAQmxClearTask(TaskHandle h) { T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake)."); t->cleared = 1; return 0; }
int32_t DAQmxWaitUntilTaskDone(TaskHandle h, double w) { return get(h) ? 0 : fail(-200088, "Task is invalid (fake)."); }
int32_t DAQmxReadAnalogF64(TaskHandle h, int32_t n, double timeout, uint32_t fill, double *arr, uint32_t size, int32_t *read, void *reserved) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  if (fill != 0) return fail(-200077, "Only GroupByChannel is faked.");
  if (n == 666) { volatile int *p = (int *)0; return *p; }
  if (n == 777) usleep(5000000);
  if (n == 5000) return fail(-200284, "Some or all of the samples requested have not yet been acquired (fake).");
  if ((uint32_t)(n * t->chans) > size) return fail(-200229, "Array too small (fake).");
  for (unsigned c = 0; c < t->chans; c++) for (int s = 0; s < n; s++) arr[c * n + s] = c * 1000 + s;
  *read = n; return 0;
}
int32_t DAQmxWriteAnalogF64(TaskHandle h, int32_t n, uint32_t autoStart, double timeout, uint32_t layout, const double *arr, int32_t *written, void *reserved) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  for (unsigned i = 0; i < t->chans * n && i < 64; i++) last_ao[i] = arr[i];
  if (autoStart) t->started = 1;
  *written = n; return 0;
}
int32_t DAQmxReadDigitalLines(TaskHandle h, int32_t n, double timeout, uint32_t fill, uint8_t *arr, uint32_t size, int32_t *read, int32_t *bytes, void *reserved) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  if ((uint32_t)(n * t->chans * t->lines) > size) return fail(-200229, "Array too small (fake).");
  for (unsigned c = 0; c < t->chans; c++) for (unsigned s = 0; s < n * t->lines; s++) arr[c * n * t->lines + s] = (c + s) % 2;
  *read = n; *bytes = t->lines; return 0;
}
int32_t DAQmxWriteDigitalLines(TaskHandle h, int32_t n, uint32_t autoStart, double timeout, uint32_t layout, const uint8_t *arr, int32_t *written, void *reserved) {
  T *t = get(h); if (!t) return fail(-200088, "Task is invalid (fake).");
  last_do_n = t->chans * t->lines * n; for (int i = 0; i < last_do_n && i < 64; i++) last_do[i] = arr[i];
  *written = n; return 0;
}
int32_t DAQmxReadCounterScalarU32(TaskHandle h, double timeout, uint32_t *v, void *reserved) { if (!get(h)) return fail(-200088, "Task is invalid (fake)."); *v = 42; return 0; }
int32_t DAQmxGetExtendedErrorInfo(char *s, uint32_t size) { snprintf(s, size, "%s", lasterr); return 0; }
int32_t DAQmxGetErrorString(int32_t code, char *s, uint32_t size) { snprintf(s, size, "Error %d (fake short text)", code); return 0; }
int32_t DAQmxGetSysDevNames(char *data, uint32_t size) {
  const char *list = "Dev1, cDAQ1Mod1";
  if (data == 0 || size == 0) return (int32_t)strlen(list) + 1;
  if (size < strlen(list) + 1) return -200228;
  strcpy(data, list); return 0;
}
int32_t DAQmxGetDevProductType(const char *dev, char *data, uint32_t size) { snprintf(data, size, "%s", strcmp(dev, "Dev1") == 0 ? "USB-6009" : "NI 9201"); return 0; }
double fake_daqmx_last_ao(int i) { return last_ao[i & 63]; }
int fake_daqmx_last_do(int i) { return last_do[i & 63]; }
int fake_daqmx_live_tasks(void) { int n = 0; for (int i = 0; i < 16; i++) if (tasks[i].used && !tasks[i].cleared) n++; return n; }
`;

/** Builds the fake library, or says why not (no C compiler on this machine). Not for Windows. */
export function buildFakeDaqmx(): string | { skip: string } {
  if (process.platform === 'win32') return { skip: 'The fake DAQmx library is built for macOS and Linux test machines.' };
  const ext = process.platform === 'darwin' ? 'dylib' : 'so';
  const dir = mkdtempSync(join(tmpdir(), 'lf-daqmx-fake-'));
  const c = join(dir, 'fake_nidaqmx.c');
  const lib = join(dir, `libfake_nidaqmx.${ext}`);
  writeFileSync(c, FAKE_DAQMX);
  for (const cc of [process.env.CC, 'cc', 'clang', 'gcc'].filter(Boolean) as string[]) {
    try {
      execFileSync(cc, ['-shared', '-fPIC', '-O0', '-o', lib, c], { stdio: 'pipe' });
      return lib;
    } catch {
      /* try the next compiler */
    }
  }
  return { skip: 'No C compiler (cc, clang or gcc) is available, so the fake DAQmx library was not built.' };
}
