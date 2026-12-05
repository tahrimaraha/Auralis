// Small live previews of a pet, drawn with the same renderer as the desktop overlay.
import { useEffect, useRef } from 'react';
import type { AnimName, PetPack } from '../../../shared/types';
import { drawParticles, drawPet, loadPack, packFromCanvas, type LoadedPack } from '../../lib/sprites';

interface Props {
  pack: PetPack;
  /** Atlas already in memory (studio / upload previews). */
  atlas?: HTMLCanvasElement;
  anim?: AnimName;
  animStart?: number;
  facing?: 'left' | 'right';
  size?: number;
  width?: number;
  height?: number;
  speed?: number;
  bust?: string;
  /** Walk back and forth across the canvas, switching activities. */
  roam?: boolean;
  className?: string;
}

const ROAM: Array<[AnimName, number]> = [['walk', 4200], ['sit', 2600], ['lookAround', 3000], ['walk', 3800], ['play', 2600], ['run', 1800], ['groom', 2600], ['happy', 2200]];

export function PetCanvas({ pack, atlas, anim = 'idle', animStart, facing = 'right', size = 96, width, height, speed = 1, bust, roam, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ anim, animStart, facing });
  live.current = { anim, animStart, facing };
  useEffect(() => {
    let lp: LoadedPack | null = atlas ? packFromCanvas(pack, atlas) : null;
    let stop = false;
    if (!lp) loadPack(pack, bust).then((l) => { lp = l; }).catch(() => {});
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    const W = width ?? size * 1.8, H = height ?? size * 1.35;
    c.width = W * dpr; c.height = H * dpr;
    c.style.width = `${W}px`; c.style.height = `${H}px`;
    const ctx = c.getContext('2d')!;
    const start = performance.now();
    let x = W / 2, dir: 1 | -1 = 1, step = 0, stepAt = Date.now(), lastT = performance.now();
    let roamAnim: AnimName = 'walk';
    const frame = (t: number) => {
      if (stop) return;
      const now = Date.now();
      const dt = (t - lastT) / 1000; lastT = t;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (lp) {
        let a = live.current.anim, f = live.current.facing, as = live.current.animStart ?? now - (t - start);
        if (roam) {
          const [ra, dur] = ROAM[step % ROAM.length];
          if (now - stepAt > dur) { step++; stepAt = now; if (Math.random() < 0.5) dir = (dir * -1) as 1 | -1; }
          roamAnim = ra;
          const v = ra === 'walk' ? 45 : ra === 'run' ? 140 : 0;
          x += v * dir * dt * (size / 96);
          const margin = size * 0.6;
          if (x < margin) { x = margin; dir = 1; }
          if (x > W - margin) { x = W - margin; dir = -1; }
          a = roamAnim; f = dir > 0 ? 'right' : 'left'; as = stepAt;
        }
        drawPet(ctx, lp, { id: pack.id, x: roam ? x : W / 2, y: H - 6, anim: a, animStart: as, facing: f, height: size, speed, rotation: 0 }, now);
        if (a === 'sleep') drawParticles(ctx, [{ kind: 'zzz', born: now - ((now / 1) % 2600), life: 2600, dx: 0, dy: 0 }], W / 2, H - 6, size, now);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return () => { stop = true; };
  }, [pack, atlas, size, width, height, speed, bust, roam]);
  return <canvas ref={ref} className={className} />;
}
