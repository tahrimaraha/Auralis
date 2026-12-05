// A miniature desktop that runs the real behavior engine, so you can see how
// pets act (walking, perching on a window, chasing your cursor, meeting
// each other) before or alongside the real desktop.
import { useEffect, useRef, useState } from 'react';
import type { AnimName, AppState, PetSnapshot } from '../../../shared/types';
import { BehaviorEngine } from '../../../main/engine/behavior';
import type { Floor } from '../../../main/engine/world';
import { drawParticles, drawPet, loadImage, loadPack, packUrl, type LoadedPack } from '../../lib/sprites';
import { api } from '../hooks';
import { Card, PageHead } from '../components/ui';
import { PetCanvas } from '../components/PetCanvas';

const W = 860, H = 440;
const ALL: AnimName[] = ['idle', 'blink', 'walk', 'run', 'sit', 'happy', 'sleep', 'fallAsleep', 'wake', 'jump', 'stretch', 'play', 'lookAround', 'lookUp', 'groom', 'roll', 'drag'];

export function Preview({ state, petId }: { state: AppState; petId?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [focusPet, setFocusPet] = useState(petId ?? state.pets[0]?.id);
  const [snaps, setSnaps] = useState<PetSnapshot[]>([]);
  useEffect(() => {
    const c = ref.current!;
    const dpr = window.devicePixelRatio || 1;
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    const engine = new BehaviorEngine();
    const win = { x: 470, y: 190, w: 300, h: 170 };
    const floors: Floor[] = [
      { id: 'ground:0', kind: 'ground', y: H - 30, x0: 0, x1: W },
      { id: 'win:1:0', kind: 'window', windowId: 1, y: win.y, x0: win.x, x1: win.x + win.w },
    ];
    const pets = state.pets.filter((p) => p.enabled).map((p) => ({ ...p, size: Math.min(p.size, 84), placement: 'desktop' as const, hidden: false, lastPosition: undefined }));
    const packs = new Map(state.packs.map((p) => [p.id, p]));
    engine.sync(pets, packs, floors, Date.now());
    const loaded = new Map<string, LoadedPack>();
    state.packs.forEach((p) => loadPack(p).then((l) => loaded.set(p.id, l)).catch(() => {}));
    const pairImgs = new Map<string, HTMLImageElement>();
    fetch(packUrl('_pairs', 'pairs.json')).then((r) => r.json()).then((pairs) => {
      engine.setPairs(pairs);
      for (const pr of pairs) for (const f of [pr.awake, pr.asleep]) loadImage(packUrl('_pairs', f)).then((i) => pairImgs.set(f, i));
    }).catch(() => {});
    let cursor = { x: -999, y: -999 }, moved = 0, stop = false, lastUi = 0;
    const onMove = (e: MouseEvent) => {
      const r = c.getBoundingClientRect();
      cursor = { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
      moved = Date.now();
    };
    const onDown = (e: MouseEvent) => {
      onMove(e);
      const hit = engine.snapshot(Date.now()).find((s) => Math.abs(s.x - cursor.x) < s.height * 0.5 && cursor.y < s.y && cursor.y > s.y - s.height);
      if (hit) engine.grab(hit.id, cursor, Date.now());
      (c as HTMLCanvasElement & { held?: string }).held = hit?.id;
    };
    const onUp = () => {
      const held = (c as HTMLCanvasElement & { held?: string }).held;
      if (held) engine.release(held, Date.now());
    };
    c.addEventListener('mousemove', onMove);
    c.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    const frame = () => {
      if (stop) return;
      const now = Date.now();
      engine.tick({
        now, floors, cursor, cursorMovedAt: moved, activityFrequency: state.settings.activityFrequency * 1.6,
        directive: { visible: true, force: 'none', autonomous: true, allowChase: true, reason: '' },
        chaseEnabled: true, petsInteract: true, perchOnWindows: true,
      });
      const ss = engine.snapshot(now);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      // A tiny desktop: wallpaper, an app window, a dock.
      const g = ctx.createLinearGradient(0, 0, W, H);
      g.addColorStop(0, '#ffe1ec'); g.addColorStop(0.5, '#efe4ff'); g.addColorStop(1, '#dff3ff');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(255,255,255,0.92)'; roundRect(ctx, win.x, win.y, win.w, win.h, 14); ctx.fill();
      ctx.fillStyle = '#f6eef2'; roundRect(ctx, win.x, win.y, win.w, 26, 14); ctx.fill();
      ['#ff8f8f', '#ffd36e', '#8fe0a5'].forEach((col, i) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(win.x + 16 + i * 16, win.y + 13, 5, 0, 7); ctx.fill(); });
      ctx.fillStyle = '#d8cbd5'; for (let i = 0; i < 5; i++) ctx.fillRect(win.x + 20, win.y + 48 + i * 20, 160 + ((i * 37) % 90), 8);
      ctx.fillStyle = 'rgba(255,255,255,0.6)'; roundRect(ctx, W / 2 - 170, H - 28, 340, 24, 12); ctx.fill();
      for (const s of ss.filter((x) => x.visible).sort((a, b) => a.y - b.y)) {
        if (s.pairArt && pairImgs.get(s.pairArt)) {
          const img = pairImgs.get(s.pairArt)!;
          const sc = s.height / (loaded.get(s.packId)?.pack.baseHeight ?? 150);
          ctx.drawImage(img, s.x - (img.width * sc) / 2, s.y - img.height * sc, img.width * sc, img.height * sc);
        } else {
          const lp = loaded.get(s.packId);
          if (lp) drawPet(ctx, lp, s, now, { airborne: ['jump', 'fall', 'drag'].includes(s.anim) });
        }
        drawParticles(ctx, s.particles, s.x, s.y, s.height, now);
      }
      if (now - lastUi > 400) { lastUi = now; setSnaps(ss); }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    return () => { stop = true; window.removeEventListener('mouseup', onUp); };
  }, [state.pets.length, state.packs.length]);

  const pet = state.pets.find((p) => p.id === focusPet);
  const pack = state.packs.find((p) => p.id === pet?.packId);
  return (
    <div className="page">
      <PageHead kicker="Desktop pet preview" title="A tiny desktop to play in" />
      <Card tone="cream" className="preview-card">
        <canvas ref={ref} className="mini-desktop" style={{ width: '100%', aspectRatio: `${W} / ${H}` }} />
        <div className="preview-status">
          {snaps.map((s) => <span key={s.id}><strong>{s.name}</strong> {s.activity}</span>)}
        </div>
        <p className="fine">This runs the same behavior engine as your desktop. Move your mouse in here to get chased, drag a pet onto the window, or click one.</p>
      </Card>
      {pet && pack && (
        <Card tone="lilac">
          <div className="row between">
            <h2>Every animation for {pet.name}</h2>
            <div className="pet-tabs">{state.pets.map((p) => <button key={p.id} className={p.id === pet.id ? 'active' : ''} onClick={() => setFocusPet(p.id)}>{p.name}</button>)}</div>
          </div>
          <div className="anim-gallery">
            {ALL.map((a) => (
              <button key={a} className="anim-tile" title="Make the desktop pet do this" onClick={() => {
                const cmd = ({ sleep: 'sleep', fallAsleep: 'sleep', wake: 'wake', walk: 'walk', run: 'run', sit: 'sit', jump: 'jump', stretch: 'stretch', play: 'play', groom: 'groom', roll: 'roll', lookAround: 'lookAround', lookUp: 'lookAround', happy: 'sit' } as const)[a as string];
                if (cmd) void api.command(pet.id, cmd);
              }}>
                <PetCanvas pack={pack} anim={a} size={70} width={130} height={100} speed={pet.speed} />
                <span>{a}</span>
              </button>
            ))}
          </div>
          <p className="fine">Click a tile to make {pet.name} do it on your real desktop.</p>
        </Card>
      )}
    </div>
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
