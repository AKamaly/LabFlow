// One LabFlow per user data folder. A second copy would offer the first one's live recovery files
// as "left from last session" (and delete them on Discard), write the same settings.json and secrets.json, and fight
// it for USB instruments. The second launch hands over to the first, which comes to the front, and quits.
// No Electron import here, so it unit-tests with a fake app.

export interface SingleInstanceApp {
  requestSingleInstanceLock(): boolean;
  on(event: 'second-instance', listener: (...args: unknown[]) => void): unknown;
  quit(): void;
}

/**
 * True when this process holds the lock. Otherwise it quits, and false comes back. `onSecond` gets the second
 * launch's command line and working folder (Electron's second-instance arguments), so a file double-clicked on
 * Windows while LabFlow runs opens in this one (open-files.ts).
 */
export function claimSingleInstance(app: SingleInstanceApp, onSecond: (argv: string[], cwd: string) => void): boolean {
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return false;
  }
  app.on('second-instance', (_event: unknown, argv: unknown, cwd: unknown) =>
    onSecond(Array.isArray(argv) ? argv.map(String) : [], typeof cwd === 'string' ? cwd : ''));
  return true;
}

/** Brings a window to the front: restores it when minimised. */
export function focusWindow(win: { isDestroyed(): boolean; isMinimized(): boolean; restore(): void; show(): void; focus(): void } | null | undefined): void {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}
