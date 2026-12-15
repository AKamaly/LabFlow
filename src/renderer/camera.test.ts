import { describe, expect, it } from 'vitest';
import { grabFrame, handleCameraRequest, listCameras, type MediaDevicesLike } from './camera';

function fake(over: Partial<MediaDevicesLike> & { labels?: boolean } = {}) {
  const stopped: number[] = [];
  let allowed = over.labels ?? false;
  const media: MediaDevicesLike = {
    enumerateDevices: async () => [
      { kind: 'audioinput', deviceId: 'mic', label: 'Mic' },
      { kind: 'videoinput', deviceId: 'c1', label: allowed ? 'FaceTime HD' : '' },
      { kind: 'videoinput', deviceId: 'c2', label: allowed ? 'USB Cam' : '' },
    ],
    getUserMedia: async () => {
      allowed = true;
      return { getTracks: () => [{ stop: () => stopped.push(1) }] };
    },
    ...over,
  };
  return { media, stopped };
}

describe('camera', () => {
  it('lists only video inputs and asks permission once to get names', async () => {
    const f = fake();
    expect(await listCameras({ media: f.media })).toEqual([{ id: 'c1', label: 'FaceTime HD' }, { id: 'c2', label: 'USB Cam' }]);
    expect(f.stopped.length).toBe(1);
  });
  it('falls back to numbered names when permission is refused', async () => {
    const f = fake({ getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } });
    expect(await listCameras({ media: f.media })).toEqual([{ id: 'c1', label: 'Camera 1' }, { id: 'c2', label: 'Camera 2' }]);
  });
  it('grabs one frame and always releases the camera', async () => {
    const f = fake({ labels: true });
    const frame = { w: 2, h: 1, rgba: new Uint8Array(8) };
    const r = await handleCameraRequest({ op: 'grab', deviceId: 'c1' }, { media: f.media, capture: async () => frame });
    expect(r).toEqual({ frame });
    expect(f.stopped.length).toBe(1);
    await expect(grabFrame('c1', { media: f.media, capture: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
    expect(f.stopped.length).toBe(2);
  });
  it('explains permission and missing-camera errors', async () => {
    const mk = (name: string) => fake({ getUserMedia: async () => { throw Object.assign(new Error('x'), { name }); } }).media;
    await expect(grabFrame('c1', { media: mk('NotAllowedError') })).rejects.toThrow('System Settings');
    await expect(grabFrame('c1', { media: mk('NotFoundError') })).rejects.toThrow('not found');
    await expect(grabFrame('c1', {})).rejects.toThrow('no camera support');
  });
});
