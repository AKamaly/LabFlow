// Camera access for the engine's Camera List and Grab Image nodes. The engine asks through the UI bridge and
// this file answers with getUserMedia: one frame per grab, and the camera is released right after.
import type { CameraReply, CameraRequest } from '../engine/registry';

export interface MediaDevicesLike {
  enumerateDevices(): Promise<{ kind: string; deviceId: string; label: string }[]>;
  getUserMedia(c: unknown): Promise<MediaStreamLike>;
}
export interface MediaStreamLike { getTracks(): { stop(): void }[] }
export interface Frame { w: number; h: number; rgba: Uint8Array }
export interface CameraDeps {
  media?: MediaDevicesLike;
  /** Turns a live stream into one frame. The default draws a <video> into a canvas. */
  capture?: (stream: MediaStreamLike) => Promise<Frame>;
}

const stopAll = (s: MediaStreamLike): void => s.getTracks().forEach((t) => t.stop());

function mediaOf(deps: CameraDeps): MediaDevicesLike {
  const m = deps.media ?? (typeof navigator !== 'undefined' ? (navigator.mediaDevices as unknown as MediaDevicesLike | undefined) : undefined);
  if (!m) throw new Error('This window has no camera support.');
  return m;
}

function explain(e: unknown): Error {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new Error('Camera permission was denied. Allow LabFlow under System Settings, Privacy and Security, Camera.');
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return new Error('That camera was not found. It may be unplugged.');
  if (name === 'NotReadableError') return new Error('The camera is busy. Close any other app that is using it.');
  return e instanceof Error ? e : new Error(String(e));
}

export async function listCameras(deps: CameraDeps = {}): Promise<{ id: string; label: string }[]> {
  const media = mediaOf(deps);
  let devices = (await media.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  // Names stay empty until the user has allowed the camera once.
  if (devices.length && devices.every((d) => !d.label)) {
    try {
      stopAll(await media.getUserMedia({ video: true }));
      devices = (await media.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    } catch {
      // Keep the unnamed list. Grab reports the permission error.
    }
  }
  return devices.map((d, n) => ({ id: d.deviceId, label: d.label || `Camera ${n + 1}` }));
}

async function captureFromVideo(stream: MediaStreamLike): Promise<Frame> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream as unknown as MediaStream;
  await new Promise<void>((resolve, reject) => {
    // Minor 18: a camera that never starts gives up after 5 s; the caller stops its tracks.
    const timer = setTimeout(() => reject(new Error('The camera did not start.')), 5000);
    video.onloadedmetadata = () => (clearTimeout(timer), resolve());
    video.onerror = () => (clearTimeout(timer), reject(new Error('The camera did not start.')));
  });
  await video.play();
  // Skip the first frames: many cameras are dark until exposure settles.
  await new Promise<void>((resolve) => {
    let n = 0;
    const tick = () => (++n >= 3 ? resolve() : video.requestVideoFrameCallback(tick));
    video.requestVideoFrameCallback(tick);
  });
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const g = canvas.getContext('2d');
  if (!g || !canvas.width || !canvas.height) throw new Error('The camera gave no picture.');
  g.drawImage(video, 0, 0);
  const px = g.getImageData(0, 0, canvas.width, canvas.height);
  return { w: canvas.width, h: canvas.height, rgba: new Uint8Array(px.data) };
}

export async function grabFrame(deviceId: string, deps: CameraDeps = {}): Promise<Frame> {
  const media = mediaOf(deps);
  let stream: MediaStreamLike;
  try {
    stream = await media.getUserMedia({ video: { deviceId: { exact: deviceId } }, audio: false });
  } catch (e) {
    throw explain(e);
  }
  try {
    return await (deps.capture ?? captureFromVideo)(stream);
  } finally {
    stopAll(stream);
  }
}

/** The UiBridge `camera` handler for this window. */
export async function handleCameraRequest(req: CameraRequest, deps: CameraDeps = {}): Promise<CameraReply> {
  if (req.op === 'list') return { devices: await listCameras(deps) };
  return { frame: await grabFrame(req.deviceId, deps) };
}
