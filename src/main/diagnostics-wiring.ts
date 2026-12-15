// Diagnostics wiring: the log file in app.getPath('logs'), crash and error handlers for main, the
// engine's output and memory deaths, renderer console errors, and the two Help commands. index.ts calls
// setupDiagnostics() once, first thing; ipc-handlers.ts calls copyDiagnostics() and reportBug() from the menu.
import { basename, join } from 'node:path';
import os from 'node:os';
import * as electron from 'electron';
import { t } from '../shared/i18n';
import { bugReportUrl, diagnosticsText, type SystemInfo } from './diagnostics';
import type { EngineHostOptions } from './engine-host';
import { ENGINE_SERVICE_NAME, engineHeapMb, forkEngineProcess } from './engine-process';
import { createLogger, describeError, type Logger } from './log';

let logger: Logger | null = null;
/** When Electron last reported the engine gone for lack of memory (child-process-gone reason 'oom'). */
let lastEngineOomAt = 0;
let lastErrorDialogAt = 0;

/** The diagnostics log, once setupDiagnostics ran. */
export function log(): Logger | null {
  return logger;
}

function systemInfo(): SystemInfo {
  const { app } = electron;
  const getSystemVersion = (process as { getSystemVersion?: () => string }).getSystemVersion;
  return {
    appVersion: app.getVersion(), packaged: app.isPackaged,
    electron: process.versions.electron ?? '', chrome: process.versions.chrome ?? '', node: process.versions.node,
    platform: process.platform, osVersion: getSystemVersion ? getSystemVersion() : os.release(), arch: process.arch,
  };
}

/** A non-blocking warning for an error main did not expect, at most once a minute. */
function tellUser(): void {
  const { app, dialog } = electron;
  if (!app.isReady() || Date.now() - lastErrorDialogAt < 60_000) return;
  lastErrorDialogAt = Date.now();
  void dialog.showMessageBox({ type: 'warning', message: t('dialog.unexpectedError'), detail: t('dialog.unexpectedErrorDetail') })
    .catch(() => undefined);
}

/**
 * Starts the log and the handlers. Returns the EngineHost options that cap the engine's heap and send its output
 * to the log. Dev and e2e may move the log folder with LABFLOW_LOG_DIR.
 */
export function setupDiagnostics(): Pick<EngineHostOptions, 'fork' | 'log'> {
  const { app } = electron;
  const override = !app.isPackaged ? process.env['LABFLOW_LOG_DIR'] : undefined;
  if (override) app.setAppLogsPath(override);
  const lg = createLogger({ dir: app.getPath('logs'), home: os.homedir() });
  logger = lg;
  const info = systemInfo();
  lg.write('info', 'main', `LabFlow ${info.appVersion} started (Electron ${info.electron}, ${info.platform} ${info.osVersion}, ${info.arch}).`);

  // Main: an uncaught error is logged and the user told; LabFlow keeps running (no silent crash, no silent swallow).
  process.on('uncaughtException', (e) => {
    lg.write('error', 'main', `Uncaught exception: ${describeError(e)}`);
    tellUser();
  });
  process.on('unhandledRejection', (r) => lg.write('error', 'main', `Unhandled promise rejection: ${describeError(r)}`));
  for (const level of ['error', 'warn'] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      orig(...args);
      lg.write(level, 'main', args.map((a) => (typeof a === 'string' ? a : describeError(a))).join(' '));
    };
  }

  app.on('child-process-gone', (_e, d) => {
    if (d.name === ENGINE_SERVICE_NAME && d.reason === 'oom') lastEngineOomAt = Date.now();
    if (d.reason !== 'clean-exit' && d.reason !== 'killed') {
      lg.write('error', 'main', `Child process gone: ${d.type} ${d.name ?? ''} (${d.reason}, exit code ${d.exitCode}).`);
    }
  });
  app.on('render-process-gone', (_e, _wc, d) => lg.write('error', 'main', `Window process gone (${d.reason}, exit code ${d.exitCode}).`));
  // Renderer errors: uncaught exceptions and console.error in any LabFlow page reach the log.
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (ev) => {
      const p = ev as unknown as { level?: string; message?: string; sourceId?: string; lineNumber?: number };
      if (p.level !== 'error') return;
      const where = p.sourceId ? ` (${basename(p.sourceId.split('?')[0] ?? '')}:${p.lineNumber ?? 0})` : '';
      lg.write('error', 'renderer', `${p.message ?? ''}${where}`);
    });
  });

  const heapMb = engineHeapMb({ ...(!app.isPackaged ? { env: process.env } : {}) });
  lg.write('info', 'main', `Run engine heap cap: ${heapMb} MB.`);
  return {
    fork: () => forkEngineProcess({
      fork: (o) => electron.utilityProcess.fork(join(__dirname, 'host-entry.js'), [], o),
      heapMb,
      echo: !app.isPackaged,
      log: (level, line) => lg.write(level === 'error' ? 'warn' : 'info', 'engine', line),
      recentOomReport: () => Date.now() - lastEngineOomAt < 2000,
    }),
    log: (level, message) => lg.write(level, 'main', message),
  };
}

/** Help > Copy Diagnostics: version, system and the redacted log tail to the clipboard. */
export function copyDiagnostics(): string {
  const text = diagnosticsText(systemInfo(), logger?.tail(200) ?? []);
  electron.clipboard.writeText(text);
  return text;
}

/**
 * Help > Report a Bug: copies the diagnostics, opens the fixed new-issue URL (version, OS and architecture only),
 * and tells the user to paste.
 */
export async function reportBug(window?: electron.BrowserWindow | null): Promise<void> {
  copyDiagnostics();
  await electron.shell.openExternal(bugReportUrl(systemInfo()));
  const opts = { type: 'info' as const, message: t('dialog.reportBugPaste'), detail: t('dialog.reportBugPasteDetail') };
  await (window ? electron.dialog.showMessageBox(window, opts) : electron.dialog.showMessageBox(opts));
}

/** Help > Copy Diagnostics, with a short confirmation. */
export async function copyDiagnosticsAndTell(window?: electron.BrowserWindow | null): Promise<void> {
  copyDiagnostics();
  const opts = { type: 'info' as const, message: t('dialog.diagnosticsCopied'), detail: t('dialog.diagnosticsCopiedDetail') };
  await (window ? electron.dialog.showMessageBox(window, opts) : electron.dialog.showMessageBox(opts));
}
