// PetVerse pets on web pages. Draws each browser pet in a small canvas at
// the bottom of the page, inside a closed shadow root so the page's styles
// can't touch it. Only the pet's own pixels catch the mouse.
(() => {
  if (window.top !== window || window.__petverse) return;
  window.__petverse = true;

  const BUILTIN = ['kiara', 'eren'];
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;bottom:0;width:0;height:0;z-index:2147483646;';
  const root = host.attachShadow({ mode: 'closed' });
  let pets = [];
  let raf = 0;
  let mouse = { x: -1, y: -1, at: 0 };

  async function loadPack(packId, cache) {
    let pack, blob;
    if (BUILTIN.includes(packId)) {
      pack = await (await fetch(chrome.runtime.getURL(`assets/${packId}-pet.json`))).json();
      blob = await (await fetch(chrome.runtime.getURL(`assets/${packId}-atlas.png`))).blob();
    } else if (cache[packId]) {
      pack = cache[packId].pack;
      blob = await (await fetch(cache[packId].atlas)).blob();
    } else return null;
    return { pack, img: await createImageBitmap(blob) };
  }

  async function sync() {
    const { desktop, webPets, packCache = {} } = await chrome.storage.local.get(['desktop', 'webPets', 'packCache']);
    pets.forEach((p) => p.canvas.remove());
    pets = [];
    cancelAnimationFrame(raf);
    if (!webPets) { host.remove(); return; }
    let configs = (desktop?.state?.pets ?? []).filter((p) => p.enabled && !p.hidden && p.placement !== 'desktop');
    if (!configs.length) configs = BUILTIN.map((id) => ({ id, packId: id, name: id, size: 80, speed: 1, chaseCursor: id === 'kiara' }));
    if (desktop?.state?.directive && !desktop.state.directive.visible) return;
    const sleepAll = desktop?.state?.directive?.force === 'sleep';
    for (const cfg of configs) {
      const lp = await loadPack(cfg.packId, packCache).catch(() => null);
      if (!lp) continue;
      const h = Math.min(cfg.size ?? 80, 110);
      const canvas = document.createElement('canvas');
      const W = Math.round(h * 1.9), H = Math.round(h * 1.45);
      const dpr = window.devicePixelRatio || 1;
      canvas.width = W * dpr; canvas.height = H * dpr;
      canvas.style.cssText = `position:fixed;bottom:0;width:${W}px;height:${H}px;pointer-events:none;cursor:grab;`;
      root.appendChild(canvas);
      const pet = {
        cfg, ...lp, canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }), W, H, h, dpr,
        x: 80 + Math.random() * (innerWidth - 160), dir: Math.random() < 0.5 ? -1 : 1,
        anim: sleepAll ? 'sleep' : 'idle', animStart: performance.now(), until: performance.now() + 2000, hop: 0, hearts: [],
      };
      canvas.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); poke(pet); });
      pets.push(pet);
    }
    if (pets.length && !host.isConnected) document.documentElement.appendChild(host);
    raf = requestAnimationFrame(loop);
  }

  function setAnim(p, anim, ms) { p.anim = anim; p.animStart = performance.now(); p.until = performance.now() + ms; }

  function poke(p) {
    p.hearts.push({ born: performance.now() });
    if (p.anim === 'sleep') return setAnim(p, 'stretch', 1800);
    const r = Math.random();
    if (r < 0.4) { p.hop = performance.now(); setAnim(p, 'jump', 600); }
    else setAnim(p, r < 0.7 ? 'happy' : 'roll', 2500);
  }

  function decide(p) {
    if (p.anim === 'sleep' && Math.random() < 0.7) return setAnim(p, 'sleep', 15000);
    const r = Math.random();
    if (r < 0.35) { p.dir = Math.random() < 0.5 ? -1 : 1; return setAnim(p, 'walk', 2500 + Math.random() * 4000); }
    if (r < 0.45) return setAnim(p, 'run', 1500);
    if (r < 0.6) return setAnim(p, 'sit', 4000 + Math.random() * 4000);
    if (r < 0.7) return setAnim(p, 'groom', 3500);
    if (r < 0.8) return setAnim(p, 'play', 3000);
    if (r < 0.88) return setAnim(p, 'lookAround', 3500);
    return setAnim(p, 'sleep', 20000 + Math.random() * 20000);
  }

  function frameOf(p, t) {
    const def = p.pack.animations[p.anim] ?? p.pack.animations.idle;
    const i = Math.floor(((t - p.animStart) / 1000) * def.fps * (p.cfg.speed ?? 1));
    return { def, name: def.frames[def.loop ? i % def.frames.length : Math.min(def.frames.length - 1, i)] };
  }

  let last = performance.now();
  function loop(t) {
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    for (const p of pets) {
      const k = (p.h / 96) * (p.cfg.speed ?? 1);
      const chasing = p.cfg.chaseCursor && performance.now() - mouse.at < 1500 && innerHeight - mouse.y < 260 && p.anim !== 'sleep';
      if (chasing) {
        const dx = mouse.x - p.x;
        if (Math.abs(dx) > 30) { p.dir = Math.sign(dx); if (p.anim !== 'run' && p.anim !== 'walk') setAnim(p, Math.abs(dx) > 150 ? 'run' : 'walk', 1500); }
        else if (p.anim !== 'play') setAnim(p, 'play', 1500);
      } else if (t > p.until) decide(p);
      if (p.anim === 'walk') p.x += p.dir * 50 * k * dt;
      if (p.anim === 'run') p.x += p.dir * 170 * k * dt;
      if (p.x < p.W / 2) { p.x = p.W / 2; p.dir = 1; }
      if (p.x > innerWidth - p.W / 2) { p.x = innerWidth - p.W / 2; p.dir = -1; }
      draw(p, t);
    }
    raf = requestAnimationFrame(loop);
  }

  function draw(p, t) {
    const { ctx, W, H, dpr, pack, img } = p;
    const { def, name } = frameOf(p, t);
    const fr = pack.frames[name];
    p.canvas.style.left = `${Math.round(p.x - W / 2)}px`;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
    if (!fr) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const s = p.h / pack.baseHeight;
    const e = (t - p.animStart) / 1000;
    let dy = 0, sy = 1, rot = 0;
    if (def.motion === 'breathe' || def.motion === 'purr') sy = 1 + 0.015 * Math.sin(e * 2.4);
    if (def.motion === 'sleep') sy = 1 + 0.03 * Math.sin(e * 1.7);
    if (def.motion === 'gait') { dy = -Math.abs(Math.sin(e * 14)) * p.h * 0.04; rot = Math.sin(e * 7) * 2; }
    if (def.motion === 'gallop') { dy = -Math.abs(Math.sin(e * 10)) * p.h * 0.1; rot = Math.sin(e * 10) * 4; }
    if (def.motion === 'roll') rot = Math.sin(e * 2.6) * 11;
    if (p.hop) { const k = (t - p.hop) / 600; if (k < 1) dy -= Math.sin(k * Math.PI) * p.h * 0.5; else p.hop = 0; }
    const flip = fr.facing === 'right' && p.dir < 0 ? -1 : fr.facing === 'left' && p.dir > 0 ? -1 : 1;
    ctx.fillStyle = 'rgba(60,30,40,0.15)';
    ctx.beginPath(); ctx.ellipse(W / 2, H - 4, fr.w * s * 0.36, p.h * 0.05, 0, 0, 7); ctx.fill();
    ctx.save();
    ctx.translate(W / 2, H - 3 + dy);
    ctx.rotate((rot * flip * Math.PI) / 180);
    ctx.scale(flip * s, s * sy);
    ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h, -fr.w / 2, -fr.h, fr.w, fr.h);
    ctx.restore();
    p.hearts = p.hearts.filter((h) => t - h.born < 1400);
    for (const h of p.hearts) {
      const k = (t - h.born) / 1400;
      ctx.globalAlpha = 1 - k;
      ctx.font = `${Math.round(p.h * 0.22)}px sans-serif`;
      ctx.fillText('💗', W / 2 + 10, H - p.h - k * 30);
      ctx.globalAlpha = 1;
    }
  }

  // Let clicks through everywhere except the pet's own pixels.
  addEventListener('mousemove', (e) => {
    mouse = { x: e.clientX, y: e.clientY, at: performance.now() };
    for (const p of pets) {
      const r = p.canvas.getBoundingClientRect();
      let solid = false;
      if (e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom) {
        const a = p.ctx.getImageData((e.clientX - r.left) * p.dpr, (e.clientY - r.top) * p.dpr, 1, 1).data[3];
        solid = a > 30;
      }
      p.canvas.style.pointerEvents = solid ? 'auto' : 'none';
    }
  }, { passive: true });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.webPets || changes.desktop?.newValue?.state?.pets?.length !== changes.desktop?.oldValue?.state?.pets?.length) sync();
  });
  sync();
})();
