// Software updates across processes. Main owns the check, the download and the install; the window
// shows a small notice (src/renderer/updater/UpdateNotice.tsx) and the Updates section of Settings.

export const UPDATE_IPC = {
  /** main to renderer: UpdateState, on every change. */
  state: 'update:state',
  getState: 'update:getState',
  /** invoke(): a check the user asked for (Help > Check for Updates, or Settings). */
  check: 'update:check',
  /** invoke(): Download (or Open Download Page when this copy cannot update itself). */
  download: 'update:download',
  /** invoke(): Restart to Update. */
  install: 'update:install',
  /** invoke(): Later. Hides the notice until the next check finds something. */
  dismiss: 'update:dismiss',
  getPrefs: 'update:getPrefs',
  setAutoCheck: 'update:setAutoCheck',
} as const;

/** "install": LabFlow downloads and installs it. "page": LabFlow opens the release page (deb, a read-only location). */
export type UpdateMethod = 'install' | 'page';

export type UpdateState =
  | { s: 'idle' }
  | { s: 'checking' }
  | { s: 'available'; version: string; method: UpdateMethod }
  | { s: 'downloading'; version: string; percent: number }
  | { s: 'ready'; version: string }
  | { s: 'failed'; version: string; error: string };

export interface UpdatePrefsInfo {
  autoCheck: boolean;
  /** False in development and test builds, and in a built LabFlow app: updates are off there. */
  enabled: boolean;
  version: string;
}

export interface UpdateApi {
  getState(): Promise<UpdateState>;
  onState(cb: (s: UpdateState) => void): () => void;
  check(): Promise<void>;
  download(): Promise<void>;
  install(): Promise<void>;
  dismiss(): Promise<void>;
  getPrefs(): Promise<UpdatePrefsInfo>;
  setAutoCheck(on: boolean): Promise<UpdatePrefsInfo>;
}

declare module './ipc' {
  interface LfApi {
    /** Software updates. Optional so pages and tests without it keep working. */
    update?: UpdateApi;
  }
}
