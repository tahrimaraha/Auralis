// Turning the user's files into what the app needs: frames from a video,
// a plant cut out of its background, a photo scaled for the desktop.
import { fileToCanvas, removeBackground } from './photo';

/** Grab a few still frames from a video, spread across its length. */
export async function videoFrames(file: Blob, count = 4, max = 900): Promise<Blob[]> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement('video');
    v.muted = true;
    v.preload = 'auto';
    v.src = url;
    await new Promise<void>((resolve, reject) => {
      v.onloadeddata = () => resolve();
      v.onerror = () => reject(new Error('This video format cannot be read. Try an MP4 or MOV.'));
    });
    const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 1;
    const out: Blob[] = [];
    for (let i = 0; i < count; i++) {
      const t = dur * ((i + 0.5) / count);
      await new Promise<void>((resolve) => {
        v.onseeked = () => resolve();
        v.currentTime = Math.min(dur - 0.05, t);
      });
      const k = Math.min(1, max / Math.max(v.videoWidth, v.videoHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k);
      c.height = Math.round(v.videoHeight * k);
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
      if (blob) out.push(blob);
    }
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Cut a plant out of its photo and trim it to the plant itself. */
export async function plantCutout(file: Blob): Promise<{ canvas: HTMLCanvasElement; clean: boolean }> {
  const src = await fileToCanvas(file, 900);
  const { mask, uniform } = removeBackground(src);
  const w = src.width, h = src.height;
  const g = src.getContext('2d', { willReadFrequently: true })!;
  const img = g.getImageData(0, 0, w, h);
  let x0 = w, y0 = h, x1 = 0, y1 = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!mask[i]) { img.data[i * 4 + 3] = 0; continue; }
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // Soften the cut edge a little.
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (!mask[i]) continue;
    if (!mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) img.data[i * 4 + 3] = 150;
  }
  g.putImageData(img, 0, 0);
  if (x1 <= x0 || y1 <= y0) return { canvas: src, clean: false };
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return { canvas: out, clean: uniform };
}

/** A photo, scaled down to a sensible size for the desktop. */
export function photoCanvas(file: Blob) {
  return fileToCanvas(file, 1100);
}

/** Record from the microphone for up to `ms`. */
export async function recordAudio(ms = 3000): Promise<{ data: Uint8Array; ext: string }> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  try {
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise<void>((r) => { rec.onstop = () => r(); });
    rec.start();
    setTimeout(() => rec.state !== 'inactive' && rec.stop(), ms);
    await done;
    const blob = new Blob(chunks, { type: rec.mimeType });
    return { data: new Uint8Array(await blob.arrayBuffer()), ext: rec.mimeType.includes('mp4') ? 'm4a' : 'webm' };
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
}

export async function fileBytes(file: File): Promise<{ data: Uint8Array; ext: string }> {
  const ext = file.name.split('.').pop()?.toLowerCase() || file.type.split('/')[1] || 'mp3';
  return { data: new Uint8Array(await file.arrayBuffer()), ext };
}
