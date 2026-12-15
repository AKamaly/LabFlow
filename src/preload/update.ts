// Window.lf.update (src/shared/update.ts).
import type { IpcRenderer, IpcRendererEvent } from 'electron';
import { UPDATE_IPC, type UpdateApi, type UpdateState } from '../shared/update';

export function updateApi(ipc: IpcRenderer): UpdateApi {
  return {
    getState: () => ipc.invoke(UPDATE_IPC.getState) as Promise<UpdateState>,
    onState: (cb) => {
      const fn = (_e: IpcRendererEvent, s: UpdateState) => cb(s);
      ipc.on(UPDATE_IPC.state, fn);
      return () => ipc.removeListener(UPDATE_IPC.state, fn);
    },
    check: () => ipc.invoke(UPDATE_IPC.check) as Promise<void>,
    download: () => ipc.invoke(UPDATE_IPC.download) as Promise<void>,
    install: () => ipc.invoke(UPDATE_IPC.install) as Promise<void>,
    dismiss: () => ipc.invoke(UPDATE_IPC.dismiss) as Promise<void>,
    getPrefs: () => ipc.invoke(UPDATE_IPC.getPrefs),
    setAutoCheck: (on) => ipc.invoke(UPDATE_IPC.setAutoCheck, !!on),
  };
}
