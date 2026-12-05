// A live preview of a plant (with its butterflies), a framed photo, or an
// ocean picture (with its seagulls).
import { useEffect, useRef } from 'react';
import { alphaOf, loadImage } from '../../lib/sprites';
import { drawButterfly, drawPhoto, drawPlant, findFlowers, makeButterfly, stepButterfly, type LoadedItemImage } from '../../lib/garden';
import { drawOcean, findSparkles } from '../../lib/ocean';

interface Props {
  kind: 'plant' | 'photo' | 'ocean';
  /** A stored item image file, or an image already in memory. */
  file?: string;
  canvas?: HTMLCanvasElement;
  /** Butterflies for a plant, seagulls for an ocean picture. */
  butterflies?: number;
  frame?: 'polaroid' | 'round' | 'none';
  width?: number;
  height?: number;
}

export function ItemPreview({ kind, file, canvas, butterflies = 0, frame = 'polaroid', width = 260, height = 200 }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let stop = false;
    let li: LoadedItemImage | null = null;
    const ready = (img: HTMLImageElement | HTMLCanvasElement) => {
      const alpha = alphaOf(img);
      li = {
        img, alpha,
        flowers: kind === 'plant' ? findFlowers(alpha, img.width, img.height) : kind === 'ocean' ? findSparkles(alpha, img.width, img.height) : [],
      };
    };
    if (canvas) ready(canvas);
    else if (file) loadImage(`petverse://item/${encodeURIComponent(file)}`).then(ready).catch(() => {});
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr; c.height = height * dpr;
    c.style.width = `${width}px`; c.style.height = `${height}px`;
    const g = c.getContext('2d')!;
    const h = height * (kind === 'plant' ? 0.72 : kind === 'ocean' ? 0.62 : 0.86);
    const bs = kind === 'plant' ? Array.from({ length: Math.min(6, butterflies) }, () => makeButterfly('p', Math.random() * width, Math.random() * height * 0.4, 13 + Math.random() * 5)) : [];
    let last = performance.now();
    const loop = (t: number) => {
      if (stop) return;
      const dt = Math.min(0.1, (t - last) / 1000); last = t;
      const now = Date.now();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (li) {
        const x = width / 2, y = height - 8;
        if (kind === 'plant') {
          drawPlant(g, li, x, y, h, now, 3, 0);
          const w = h * (li.img.width / li.img.height);
          const spots = [{ id: 'p', spots: li.flowers.map((f) => ({ x: x - w / 2 + f.u * w, y: y - h + f.v * h })) }];
          for (const b of bs) { stepButterfly(b, spots, dt, now, null); drawButterfly(g, b); }
        } else if (kind === 'ocean') {
          // Keep wide pictures inside the preview.
          const aspect = li.img.width / li.img.height;
          const fit = Math.min(h, (width - 24) / Math.max(1, frame === 'round' ? 1 : aspect * 1.08));
          drawOcean(g, li, x, y, fit, now, 3, frame, butterflies);
        } else {
          drawPhoto(g, li, x, y, h, frame, 3);
        }
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    return () => { stop = true; };
  }, [kind, file, canvas, butterflies, frame, width, height]);
  return <canvas ref={ref} />;
}
