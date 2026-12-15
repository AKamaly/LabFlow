// Electron grants every web permission by default (camera, microphone, geolocation, notifications,
// HID, serial, USB, clipboard read). LabFlow's page needs one: the camera, for the camera node's image grabs
// (src/renderer/camera.ts, getUserMedia with video only). Everything else is denied, and the camera is allowed only
// for the main window's top frame at the app's page. Instruments are reached from the engine process, never from Web
// Serial, WebHID or WebUSB. No Electron import here, so it unit-tests with plain objects.

export interface PermissionAsk {
  permission: string;
  /** For 'media': what the page asked for. */
  mediaTypes?: string[];
  /** The URL of the frame asking (requestingUrl / requestingOrigin). */
  url: string;
  /** True when the asking frame is the main frame. */
  topFrame: boolean;
  /** True when the web contents is LabFlow's main window. */
  mainWindow: boolean;
}

/** Allow only video capture for the app page in the main window. */
export function allowPermission(ask: PermissionAsk, appUrl: (url: string) => boolean): boolean {
  if (ask.permission !== 'media') return false;
  if (!ask.mainWindow || !ask.topFrame || !appUrl(ask.url)) return false;
  const types = ask.mediaTypes ?? [];
  return types.length > 0 && types.every((t) => t === 'video');
}

/**
 * Permission checks (no prompt): enumerateDevices needs 'media' to list cameras with labels. Same rule, except the
 * check carries no media type, so it is allowed for the app page in the main window.
 */
export function allowPermissionCheck(ask: Omit<PermissionAsk, 'mediaTypes'>, appUrl: (url: string) => boolean): boolean {
  return ask.permission === 'media' && ask.mainWindow && appUrl(ask.url);
}
