// Window.lf.classic, the Layout setting and the Classic windows.
import type { IpcRenderer, IpcRendererEvent } from 'electron';
import { CLASSIC_IPC, type ClassicApi, type ClassicEvent } from '../shared/classic';

export function classicApi(ipc: IpcRenderer): ClassicApi {
  return {
    getLayout: () => ipc.invoke(CLASSIC_IPC.getLayout),
    setLayout: (layout) => ipc.invoke(CLASSIC_IPC.setLayout, layout),
    window: (action) => ipc.invoke(CLASSIC_IPC.window, action),
    onEvent: (cb) => {
      const fn = (_e: IpcRendererEvent, v: ClassicEvent) => cb(v);
      ipc.on(CLASSIC_IPC.event, fn);
      return () => ipc.removeListener(CLASSIC_IPC.event, fn);
    },
  };
}
