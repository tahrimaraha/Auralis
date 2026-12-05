// The behavior engine. It simulates every pet in global screen
// coordinates: walking along floors, falling, jumping onto windows, chasing
// the cursor, napping in corners, meeting other pets and reacting to clicks.
// It has no Electron imports so it can be tested on its own.
import type {
  AnimName, CarryPoint, Directive, PairArt, Particle, PetCommand, PetConfig, PetPack, PetSnapshot, Personality, SoundEvent, WorkerView,
} from '../../shared/types';
import { floorBelow, type Floor } from './world';

const GRAVITY = 2400; // points / s²
const WALK = 60; // points / s for a 96 pt pet at speed 1
const RUN = 190;

type Weights = Record<Choice, number>;
type Choice = 'idle' | 'sit' | 'wander' | 'dash' | 'look' | 'groom' | 'play' | 'roll' | 'nap' | 'perch' | 'visit' | 'hop' | 'chase';

const PERSONALITY: Record<Personality, { w: Weights; chase: number }> = {
  playful: { chase: 0.9, w: { idle: 2, sit: 2, wander: 3, dash: 2, look: 1, groom: 1, play: 4, roll: 2, nap: 1, perch: 2, visit: 3, hop: 2, chase: 3 } },
  lazy: { chase: 0.25, w: { idle: 3, sit: 4, wander: 1.5, dash: 0.3, look: 1, groom: 2, play: 0.7, roll: 0.8, nap: 5, perch: 1, visit: 1, hop: 0.3, chase: 0.4 } },
  curious: { chase: 0.6, w: { idle: 2, sit: 2, wander: 3, dash: 1, look: 4, groom: 1, play: 2, roll: 1, nap: 1.5, perch: 4, visit: 2, hop: 1, chase: 1.5 } },
  shy: { chase: 0.15, w: { idle: 3, sit: 3, wander: 2, dash: 0.5, look: 3, groom: 2, play: 1, roll: 0.5, nap: 2, perch: 1, visit: 0.5, hop: 0.5, chase: 0.2 } },
  energetic: { chase: 0.8, w: { idle: 1, sit: 1, wander: 3, dash: 4, look: 1, groom: 0.5, play: 3, roll: 1.5, nap: 0.5, perch: 3, visit: 2, hop: 3, chase: 2.5 } },
  cuddly: { chase: 0.5, w: { idle: 2, sit: 2, wander: 2, dash: 0.5, look: 1, groom: 2, play: 2, roll: 2, nap: 2, perch: 1, visit: 5, hop: 1, chase: 1.2 } },
};

type Activity =
  | { kind: 'pose'; anim: AnimName; until: number; label: string; then?: Activity }
  | { kind: 'walk'; target: number; run: boolean; label: string; then?: Activity }
  | { kind: 'jump'; x0: number; y0: number; x1: number; y1: number; t0: number; T: number; apex: number; then?: Activity; label: string }
  | { kind: 'fall'; label: string }
  | { kind: 'nap'; phase: 'settle' | 'sleep' | 'wake' | 'stretch'; until: number; label: string; forced: boolean }
  | { kind: 'chase'; until: number; nextPounce: number; label: string }
  | { kind: 'drag'; ox: number; oy: number; lastX: number; lastY: number; vx: number; vy: number; t0: number; moved: boolean; label: string }
  | { kind: 'visit'; friend: string; label: string }
  | { kind: 'together'; friend: string; until: number; leader: boolean; asleep: boolean; label: string }
  | { kind: 'hold'; anim: AnimName; label: string }
  | TaskActivity;

/** A desktop-cleaning job, as the main process plans it. */
export interface TaskPlan {
  id: string;
  /** Id of the file's icon image (sent to the overlays separately). */
  icon: string;
  /** Centres of the file's and the folder's icons, in screen points. */
  file: { x: number; y: number; size: number; estimated: boolean };
  folder: { x: number; y: number; size: number; estimated: boolean };
  speed: number;
  run: boolean;
  pickupMs: number;
  deliverMs: number;
  celebrateMs: number;
  celebration: 'hop' | 'purr' | 'roll';
}

export type EnginePhase = 'notice' | 'toFile' | 'pickup' | 'toFolder' | 'deliver' | 'wait' | 'celebrate' | 'failed' | 'cancelled' | 'helmetOff' | 'returning';

/** What happened in a job: the pet reached the folder ('arrived': now move the file), or the job is over. */
export type TaskEvent =
  | { id: string; petId: string; kind: 'phase'; phase: EnginePhase }
  | { id: string; petId: string; kind: 'arrived' }
  | { id: string; petId: string; kind: 'ended'; result: 'done' | 'failed' | 'cancelled' };

interface TaskActivity {
  kind: 'task';
  plan: TaskPlan;
  phase: EnginePhase;
  until: number;
  label: string;
  /** Where the pet was standing, to go back to afterwards. */
  start: { x: number; y: number; floorId: string | null; floorRel: number };
  since: number;
  off?: number;
  carry?: WorkerView['carry'];
  /** The outcome is known (the file moved, or not, or the job was cancelled). */
  result?: 'done' | 'failed' | 'cancelled';
  baseY?: number;
}

interface PetSim {
  cfg: PetConfig;
  pack: PetPack;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 'left' | 'right';
  anim: AnimName;
  animStart: number;
  act: Activity;
  floorId: string | null;
  /** x offset from the floor's left end, so a pet rides a moving window. */
  floorRel: number;
  particles: Particle[];
  pokes: number[];
  lastZ: number;
  rotation: number;
  /** No new cursor chase before this time. */
  chaseRest: number;
  /** Time on its own: no visits or cuddles before this. */
  socialRest: number;
  lastMeow: number;
  /** Out visiting another pet, away from its home spot. */
  away?: { returning: boolean; tag?: boolean };
}

export interface EngineInput {
  now: number;
  floors: Floor[];
  cursor: { x: number; y: number };
  /** Last time the cursor moved (epoch ms). */
  cursorMovedAt: number;
  directive: Directive;
  activityFrequency: number;
  chaseEnabled: boolean;
  petsInteract: boolean;
  perchOnWindows: boolean;
  /** Pets hidden for now (their visible hours, or pets turned off). */
  offIds?: Set<string>;
}

export class BehaviorEngine {
  private pets = new Map<string, PetSim>();
  private pairs: PairArt[] = [];
  private input!: EngineInput;
  private lastTick = 0;
  private lastForce: Directive['force'] = 'none';
  private events: SoundEvent[] = [];
  private taskEvents: TaskEvent[] = [];
  constructor(private rand: () => number = Math.random) {}

  setPairs(pairs: PairArt[]) { this.pairs = pairs; }

  /** Add, update or remove pets to match the configuration. */
  sync(configs: PetConfig[], packs: Map<string, PetPack>, floors: Floor[], now: number) {
    this.input ??= {
      now, floors, cursor: { x: 0, y: 0 }, cursorMovedAt: 0, activityFrequency: 1, chaseEnabled: true, petsInteract: true, perchOnWindows: true,
      directive: { visible: true, force: 'none', autonomous: true, allowChase: true, reason: '' },
    };
    const keep = new Set<string>();
    for (const cfg of configs) {
      const pack = packs.get(cfg.packId);
      if (!pack || !cfg.enabled || cfg.placement === 'browser') continue;
      keep.add(cfg.id);
      const existing = this.pets.get(cfg.id);
      if (existing) { existing.cfg = cfg; existing.pack = pack; continue; }
      const home = floors.find((f) => f.kind === 'home' && f.pets?.includes(cfg.id));
      const ground = floors.filter((f) => f.kind === 'ground');
      const g = home ?? ground[0];
      let x = home ? home.x0 + (home.x1 - home.x0) * (0.2 + this.rand() * 0.6)
        : cfg.lastPosition?.x ?? (g ? g.x0 + (g.x1 - g.x0) * (0.25 + this.rand() * 0.5) : 400);
      const fl = home ?? floorBelow(floors.filter((f) => f.kind !== 'home'), x, cfg.lastPosition?.y ?? (g?.y ?? 800) - 1) ?? g;
      if (fl) x = Math.min(Math.max(x, fl.x0 + 40), fl.x1 - 40);
      const sim: PetSim = {
        cfg, pack, x, y: fl?.y ?? 800, vx: 0, vy: 0, facing: this.rand() < 0.5 ? 'left' : 'right',
        anim: 'stretch', animStart: now, act: { kind: 'pose', anim: 'stretch', until: now + 1800, label: 'Waking up' },
        floorId: fl?.id ?? null, floorRel: fl ? x - fl.x0 : 0, particles: [], pokes: [], lastZ: 0, rotation: 0,
        chaseRest: now + 8000, lastMeow: -Infinity, socialRest: now + 60000 + this.pets.size * 25000,
      };
      this.pets.set(cfg.id, sim);
    }
    for (const id of [...this.pets.keys()]) {
      if (keep.has(id)) continue;
      const gone = this.pets.get(id)!;
      if (gone.act.kind === 'task' && !gone.act.result) this.taskEvents.push({ id: gone.act.plan.id, petId: id, kind: 'ended', result: 'cancelled' });
      this.pets.delete(id);
    }
  }

  has(id: string) { return this.pets.has(id); }

  /** Sounds to play since the last call. */
  drainEvents(): SoundEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  positions(): Array<{ id: string; x: number; y: number }> {
    return [...this.pets.values()].map((p) => ({ id: p.cfg.id, x: Math.round(p.x), y: Math.round(p.y) }));
  }

  /** Advance the simulation. Returns true while any pet is moving (so the caller ticks faster). */
  tick(input: EngineInput): boolean {
    this.input = input;
    const now = input.now;
    const dt = Math.min(0.1, this.lastTick ? (now - this.lastTick) / 1000 : 0.016);
    this.lastTick = now;
    const forceChanged = input.directive.force !== this.lastForce;
    this.lastForce = input.directive.force;
    let busy = false;
    for (const p of this.pets.values()) {
      if (!this.visible(p)) continue;
      if (forceChanged) this.applyForce(p, now);
      this.step(p, dt, now);
      p.particles = p.particles.filter((q) => now - q.born < q.life);
      if (p.anim === 'sleep' && now - p.lastZ > 1900) {
        p.lastZ = now;
        this.particle(p, 'zzz', 2600);
      }
      if (p.anim === 'happy' && now - p.lastZ > 1300) {
        p.lastZ = now;
        this.particle(p, 'purr', 1500);
      }
      if (p.act.kind !== 'pose' && p.act.kind !== 'nap' && p.act.kind !== 'together' && p.act.kind !== 'hold') busy = true;
      if (p.act.kind === 'nap' && p.act.phase !== 'sleep') busy = true;
    }
    return busy;
  }

  private visible(p: PetSim) {
    return this.input.directive.visible && !p.cfg.hidden && !this.input.offIds?.has(p.cfg.id);
  }

  /** The pet's home floor, if it stays in one spot rather than roaming (and isn't out visiting). */
  private homeFloor(p: PetSim): Floor | null {
    return p.away ? null : this.homeFloorOf(p);
  }

  private homeFloorOf(p: PetSim): Floor | null {
    return this.input.floors.find((f) => f.kind === 'home' && f.pets?.includes(p.cfg.id)) ?? null;
  }

  /** The open floor (a screen bottom) a pet can walk along at height y, spanning x0..x1. */
  private path(y: number, x0: number, x1: number): Floor | null {
    return this.input.floors.find((f) => f.kind === 'ground' && Math.abs(f.y - y) < 1.5 && f.x0 <= Math.min(x0, x1) && f.x1 >= Math.max(x0, x1)) ?? null;
  }

  /** Can p walk over to o? Same floor, or both on the same level with open floor between them. */
  private canReach(p: PetSim, o: PetSim): boolean {
    if (!o.floorId) return false;
    if (o.floorId === p.floorId) return true;
    const mine = this.homeFloorOf(p) ?? this.currentFloor(p);
    const theirs = this.currentFloor(o);
    if (!mine || !theirs || Math.abs(mine.y - theirs.y) > 1.5) return false;
    if (mine.kind !== 'home' && theirs.kind !== 'home') return false; // roaming pets use the old rules
    return !!this.path(mine.y, p.x, o.x);
  }

  /** Step off the home spot onto the open floor, to go and see a friend. */
  private leaveHome(p: PetSim, friend: PetSim): boolean {
    const g = this.path(p.y, p.x, friend.x);
    if (!g) return false;
    p.away = { returning: false };
    p.floorId = g.id;
    p.floorRel = p.x - g.x0;
    return true;
  }

  /** Put a pet back on its home spot (after its home moved, or it got lost). */
  private goHome(p: PetSim, home: Floor, now: number) {
    const W = this.width(p, 'sit') / 2;
    p.x = clamp(p.x, home.x0 + W, home.x1 - W);
    p.y = home.y;
    p.floorId = home.id;
    p.floorRel = p.x - home.x0;
    p.vx = 0; p.vy = 0; p.rotation = 0;
    this.particle(p, 'sparkle', 700);
    this.pose(p, 'sit', now, 1500, 'Settling in');
  }

  // ---------------------------------------------------------------- physics

  private width(p: PetSim, anim: AnimName = p.anim) {
    const frame = p.pack.frames[p.pack.animations[anim]?.frames[0]] ?? Object.values(p.pack.frames)[0];
    return frame.w * (p.cfg.size / p.pack.baseHeight);
  }

  private currentFloor(p: PetSim): Floor | null {
    if (!p.floorId) return null;
    const floors = this.input.floors;
    let f = floors.find((fl) => fl.id === p.floorId);
    if (!f && p.floorId.startsWith('win:')) {
      // The window's visible edge was re-split; find the same window again.
      const wid = Number(p.floorId.split(':')[1]);
      f = floors.find((fl) => fl.windowId === wid && p.x >= fl.x0 && p.x <= fl.x1);
    }
    return f ?? null;
  }

  private step(p: PetSim, dt: number, now: number) {
    const a = p.act;
    if (a.kind === 'drag') return this.stepDrag(p, a, now);
    if (a.kind === 'jump') return this.stepJump(p, a, now);
    if (a.kind === 'fall') return this.stepFall(p, dt, now);
    if (a.kind === 'task') return this.stepTask(p, a, dt, now);

    // Back home after a visit?
    if (p.away?.returning) {
      const h = this.homeFloorOf(p);
      if (!h) p.away = undefined;
      else if (Math.abs(p.y - h.y) < 1.5 && p.x >= h.x0 && p.x <= h.x1) {
        p.away = undefined;
        p.floorId = h.id;
        p.floorRel = p.x - h.x0;
      }
    }
    // Pets that stay home always stand on their spot.
    const home = this.homeFloor(p);
    if (home && p.floorId !== home.id) {
      const near = Math.abs(p.y - home.y) < 3 && p.x >= home.x0 - 2 && p.x <= home.x1 + 2;
      if (near) { p.floorId = home.id; p.floorRel = p.x - home.x0; } else this.goHome(p, home, now);
    }
    // Standing on something: follow it if it moved, fall if it vanished.
    const f = this.currentFloor(p);
    if (!f) return this.startFall(p, now);
    if (f.kind === 'window') {
      p.x = f.x0 + p.floorRel;
      if (p.x < f.x0 - 2 || p.x > f.x1 + 2) return this.startFall(p, now);
    }
    p.y = f.y;
    p.floorId = f.id;
    p.vx = 0;
    p.vy = 0;

    switch (a.kind) {
      case 'walk': this.stepWalk(p, a, f, dt, now); break;
      case 'chase': this.stepChase(p, a, f, dt, now); break;
      case 'nap': this.stepNap(p, a, now); break;
      case 'visit': this.stepVisit(p, a, f, dt, now); break;
      case 'together':
        // Cuddled up at bedtime: stay together until it's time to wake.
        if (a.asleep && this.input.directive.force === 'sleep') a.until = Math.max(a.until, now + 5000);
        if (now > a.until) this.endTogether(p, now);
        break;
      case 'pose':
        if (now > a.until) {
          if (a.then) this.begin(p, a.then, now);
          else this.decide(p, now);
        }
        break;
      case 'hold': break;
    }
    p.floorRel = p.x - f.x0;
    this.maybeStartChase(p, dt, now);
  }

  private startFall(p: PetSim, now: number) {
    p.floorId = null;
    p.act = { kind: 'fall', label: 'Falling' };
    this.setAnim(p, 'fall', now);
  }

  private stepFall(p: PetSim, dt: number, now: number) {
    const prevY = p.y;
    p.vy += GRAVITY * dt;
    p.x += p.vx * dt;
    p.vx *= 0.985;
    p.y += p.vy * dt;
    // Land on the first floor crossed on the way down.
    const home = this.homeFloor(p);
    if (home && (p.y > home.y + 200 || p.x < home.x0 - 400 || p.x > home.x1 + 400)) return this.goHome(p, home, now);
    const landing = (home ? [home] : this.input.floors.filter((f) => f.kind !== 'home'))
      .filter((f) => p.x >= f.x0 && p.x <= f.x1 && f.y >= prevY - 0.5 && f.y <= p.y)
      .sort((a, b) => a.y - b.y)[0];
    if (landing) return this.land(p, landing, now);
    // Fell off every screen (e.g. a monitor was unplugged): put it back on a ground floor.
    const lowest = Math.max(...this.input.floors.map((f) => f.y));
    if (p.y > lowest + 400) {
      const g = this.input.floors.find((f) => f.kind === 'ground')!;
      p.x = (g.x0 + g.x1) / 2;
      p.y = g.y - 300;
      p.vy = 0;
    }
  }

  private land(p: PetSim, f: Floor, now: number) {
    p.y = f.y;
    p.vy = 0;
    p.vx = 0;
    p.floorId = f.id;
    const w = this.width(p, 'sit') / 2;
    p.x = Math.min(Math.max(p.x, f.x0 + w * 0.3), f.x1 - w * 0.3);
    p.floorRel = p.x - f.x0;
    this.particle(p, 'sparkle', 600);
    this.pose(p, 'sit', now, 900 + this.rand() * 900, 'Landed');
  }

  private jumpTo(p: PetSim, x1: number, y1: number, now: number, label: string, then?: Activity) {
    const dist = Math.hypot(x1 - p.x, y1 - p.y);
    const T = Math.min(1100, 420 + dist * 0.9) / p.cfg.speed;
    const apex = Math.min(p.y, y1) - 40 - Math.min(140, dist * 0.18);
    p.facing = x1 < p.x ? 'left' : x1 > p.x ? 'right' : p.facing;
    p.act = { kind: 'jump', x0: p.x, y0: p.y, x1, y1, t0: now, T, apex, then, label };
    p.floorId = null;
    this.setAnim(p, 'jump', now);
  }

  private stepJump(p: PetSim, a: Extract<Activity, { kind: 'jump' }>, now: number) {
    const t = Math.min(1, (now - a.t0) / a.T);
    // Quadratic Bezier through the apex gives a natural arc.
    const cx = (a.x0 + a.x1) / 2;
    const cy = 2 * a.apex - (a.y0 + a.y1) / 2;
    const prevX = p.x;
    const prevY = p.y;
    p.x = (1 - t) ** 2 * a.x0 + 2 * (1 - t) * t * cx + t * t * a.x1;
    p.y = (1 - t) ** 2 * a.y0 + 2 * (1 - t) * t * cy + t * t * a.y1;
    p.vx = (p.x - prevX) * 60;
    p.vy = (p.y - prevY) * 60;
    p.rotation = (p.facing === 'right' ? 1 : -1) * (t < 0.5 ? -8 : 10) * Math.sin(t * Math.PI);
    if (t >= 1) {
      p.rotation = 0;
      const home = this.homeFloor(p);
      const f = home ? (Math.abs(home.y - p.y) < 4 ? home : null) : floorBelow(this.input.floors.filter((x) => x.kind !== 'home'), p.x, p.y - 2, 3);
      if (!f || Math.abs(f.y - p.y) > 4) {
        // The target moved away mid-air: keep falling with our momentum.
        p.act = { kind: 'fall', label: 'Falling' };
        p.vy = 200;
        return;
      }
      this.land(p, f, now);
      if (a.then) this.begin(p, a.then, now);
    }
  }

  private stepWalk(p: PetSim, a: Extract<Activity, { kind: 'walk' }>, f: Floor, dt: number, now: number) {
    const speed = (a.run ? RUN : WALK) * p.cfg.speed * (p.cfg.size / 96);
    const dir = a.target < p.x ? -1 : 1;
    p.facing = dir < 0 ? 'left' : 'right';
    this.setAnim(p, a.run ? 'run' : 'walk', now);
    const step = speed * dt;
    p.vx = dir * speed;
    if (Math.abs(a.target - p.x) <= step) {
      p.x = a.target;
      p.vx = 0;
      if (a.then) this.begin(p, a.then, now);
      else this.decide(p, now);
      return;
    }
    p.x += dir * step;
    // Reached the end of this floor?
    if ((p.x < f.x0 || p.x > f.x1) && f.kind === 'home') {
      p.x = Math.min(Math.max(p.x, f.x0), f.x1);
      this.decide(p, now);
      return;
    }
    if (p.x < f.x0 || p.x > f.x1) {
      const next = this.input.floors.find((o) => o.id !== f.id && p.x >= o.x0 && p.x <= o.x1 && Math.abs(o.y - f.y) < 1);
      if (next) { p.floorId = next.id; p.floorRel = p.x - next.x0; return; } // seamless across monitors
      const lower = floorBelow(this.input.floors, p.x, f.y + 1);
      if (lower) { p.vx = dir * speed; this.startFall(p, now); p.act = { kind: 'fall', label: 'Hopping down' }; return; }
      const higher = this.input.floors
        .filter((o) => p.x + dir * 30 >= o.x0 && p.x + dir * 30 <= o.x1 && o.y < f.y && f.y - o.y < 500)
        .sort((x, y) => y.y - x.y)[0];
      p.x = Math.min(Math.max(p.x, f.x0), f.x1);
      if (higher) return this.jumpTo(p, p.x + dir * 50, higher.y, now, 'Climbing to the next screen', { ...a });
      this.decide(p, now);
    }
  }

  // -------------------------------------------------------------- behaviour

  private setAnim(p: PetSim, anim: AnimName, now: number) {
    if (p.anim !== anim) { p.anim = anim; p.animStart = now; }
  }

  private pose(p: PetSim, anim: AnimName, now: number, ms: number, label: string, then?: Activity) {
    p.act = { kind: 'pose', anim, until: now + ms, label, then };
    this.setAnim(p, anim, now);
  }

  private begin(p: PetSim, act: Activity, now: number) {
    // A queued jump (T = 0) is planned from wherever the pet is when it starts.
    if (act.kind === 'jump' && act.T === 0) return this.jumpTo(p, act.x1, act.y1, now, act.label, act.then);
    // A queued pose with no time of its own gets a few seconds from when it starts.
    if (act.kind === 'pose' && act.until <= now) act = { ...act, until: now + 2600 + this.rand() * 1500 };
    p.act = act;
    if (act.kind === 'pose' || act.kind === 'hold') this.setAnim(p, act.anim, now);
  }

  private duration(base: number, spread: number) {
    return (base + this.rand() * spread) / Math.max(0.3, this.input.activityFrequency);
  }

  /** Pick what to do next, from personality, schedule and surroundings. */
  decide(p: PetSim, now: number) {
    const d = this.input.directive;
    if (d.force === 'sleep') return this.startNap(p, now, true);
    if (p.away) {
      // Visit over: go back to its own spot.
      const h = this.homeFloorOf(p);
      if (!h) { p.away = undefined; }
      else {
        const W = this.width(p);
        const tag = p.away.tag;
        p.away = { returning: true };
        return this.walk(p, clamp(p.x, h.x0 + W, h.x1 - W), !!tag || Math.abs(p.x - (h.x0 + h.x1) / 2) > 500,
          tag ? 'Tag! Running home' : 'Heading home', { kind: 'pose', anim: 'sit', until: 0, label: 'Home again' });
      }
    }
    if (!d.autonomous) {
      p.act = { kind: 'hold', anim: 'idle', label: 'Waiting for you' };
      return this.setAnim(p, 'idle', now);
    }
    const w = { ...PERSONALITY[p.cfg.personality].w };
    if (d.force === 'walk') { w.wander *= 5; w.dash *= 2; w.nap = 0; }
    if (d.force === 'play') { w.play *= 4; w.roll *= 3; w.dash *= 2; w.hop *= 2; w.nap = 0; }
    const home = this.homeFloor(p);
    if (!this.input.perchOnWindows || home) w.perch = 0;
    if (!this.input.petsInteract || this.pets.size < 2) w.visit = 0;
    if (home && !this.pickFriend(p)) w.visit = 0;
    // Pets in their own spots visit now and then, not all the time.
    if (home) w.visit = Math.min(w.visit, 1.5);
    if (now < p.socialRest) w.visit = 0;
    if (home) w.dash *= 0.5;
    // Notice a cursor that is moving nearby, now and then.
    const c = this.input.cursor;
    const cursorNear = now - this.input.cursorMovedAt < 2000 && Math.hypot(c.x - p.x, c.y - p.y) < 700;
    if (!cursorNear || !this.canChase(p) || now < p.chaseRest) w.chase = 0;
    // Do not repeat the same thing twice in a row.
    const last = p.act.kind === 'pose' ? p.act.anim : null;
    if (last === 'sit') w.sit *= 0.3;
    if (last === 'groom') w.groom *= 0.2;
    if (last === 'play') w.play *= 0.4;
    const choice = pick(w, this.rand);
    const f = this.currentFloor(p);
    const W = this.width(p);
    const lo = f ? f.x0 + W / 2 : p.x - 200;
    const hi = f ? f.x1 - W / 2 : p.x + 200;
    switch (choice) {
      case 'idle': return this.pose(p, 'idle', now, this.duration(3000, 5000), 'Hanging out');
      case 'sit': return this.pose(p, this.rand() < 0.5 ? 'sit' : 'happy', now, this.duration(5000, 9000), 'Sitting');
      case 'look': return this.pose(p, this.rand() < 0.6 ? 'lookAround' : 'lookUp', now, this.duration(3500, 3500), 'Looking around');
      case 'groom': return this.pose(p, 'groom', now, this.duration(4000, 4000), 'Grooming');
      case 'play': {
        // Bat at something, then sometimes pounce on it and keep playing.
        if (this.rand() < 0.45) {
          const dir = p.facing === 'left' ? -1 : 1;
          const hopTo = clamp(p.x + dir * (40 + this.rand() * 50), lo, hi);
          return this.pose(p, 'play', now, this.duration(1800, 1500), 'Stalking something', {
            kind: 'jump', x0: 0, y0: 0, x1: hopTo, y1: p.y, t0: 0, T: 0, apex: 0, label: 'Pouncing!',
            then: { kind: 'pose', anim: 'play', until: 0, label: 'Batting it around' },
          });
        }
        return this.pose(p, 'play', now, this.duration(3500, 4000), 'Playing with its paws');
      }
      case 'roll': return this.pose(p, 'roll', now, this.duration(4000, 3000), 'Rolling around');
      case 'chase': return this.startChase(p, now, this.duration(7000, 8000));
      case 'hop': return this.jumpTo(p, clamp(p.x + (this.rand() - 0.5) * 160, lo, hi), p.y, now, 'Hopping');
      case 'nap': return this.startNap(p, now, false);
      case 'dash': {
        if (home) return this.walk(p, this.rand() < 0.5 ? lo : hi, true, 'Zooming around');
        // Run across the screen, sometimes onto the next monitor.
        const grounds = this.input.floors.filter((g) => g.kind === 'ground');
        const g = grounds[Math.floor(this.rand() * grounds.length)] ?? f;
        const target = g ? g.x0 + W + this.rand() * (g.x1 - g.x0 - 2 * W) : p.x;
        // From a window perch, stay on it; on the ground, dashes may cross onto another monitor.
        return this.walk(p, f?.kind === 'window' ? clamp(target, lo, hi) : target, true, 'Zooming across the screen');
      }
      case 'perch': {
        const spot = this.findPerch(p);
        if (!spot) return this.walk(p, lo + this.rand() * (hi - lo), false, 'Strolling');
        const standX = clamp(spot.x, lo, hi);
        return this.walk(p, standX, false, 'Eyeing a window', {
          kind: 'jump', x0: 0, y0: 0, x1: spot.x, y1: spot.floor.y, t0: 0, T: 0, apex: 0, label: 'Jumping onto a window',
        });
      }
      case 'visit': {
        const friend = this.pickFriend(p);
        if (!friend) return this.pose(p, 'idle', now, 3000, 'Hanging out');
        if (home && friend.floorId !== p.floorId && !this.leaveHome(p, friend)) return this.pose(p, 'idle', now, 3000, 'Hanging out');
        p.act = { kind: 'visit', friend: friend.cfg.id, label: `Visiting ${friend.cfg.name}` };
        return;
      }
      default: {
        // On a window, sometimes hop back down to the ground.
        if (f?.kind === 'window' && this.rand() < 0.35) {
          const g = floorBelow(this.input.floors.filter((x) => x.kind === 'ground'), p.x, p.y + 1);
          if (g) return this.jumpTo(p, clamp(p.x + (this.rand() - 0.5) * 200, g.x0 + W, g.x1 - W), g.y, now, 'Hopping down');
        }
        return this.walk(p, lo + this.rand() * (hi - lo), false, 'Strolling');
      }
    }
  }

  private walk(p: PetSim, target: number, run: boolean, label: string, then?: Activity) {
    p.act = { kind: 'walk', target, run, label, then };
  }

  private findPerch(p: PetSim): { floor: Floor; x: number } | null {
    const W = this.width(p, 'sit');
    const options = this.input.floors.filter((f) =>
      f.kind === 'window' && f.x1 - f.x0 > W * 1.6 && f.y < p.y - 60 && p.y - f.y < 520 &&
      [...this.pets.values()].every((o) => o === p || o.floorId !== f.id));
    if (!options.length) return null;
    const floor = options[Math.floor(this.rand() * options.length)];
    const x = floor.x0 + W + this.rand() * (floor.x1 - floor.x0 - 2 * W);
    return { floor, x };
  }

  private startNap(p: PetSim, now: number, forced: boolean) {
    if (p.act.kind === 'nap') { p.act.forced = forced; return; }
    // Sleepy pets like corners: walk to the nearest end of the floor first.
    const f = this.currentFloor(p);
    const nap: Activity = { kind: 'nap', phase: 'settle', until: now + 2600, label: 'Falling asleep', forced };
    // A friend already dozing off? Often go and curl up with them instead.
    if (this.input.petsInteract && f) {
      const sleepy = [...this.pets.values()].find((o) => o !== p && this.visible(o) && o.act.kind === 'nap' && o.act.phase !== 'wake' && o.act.phase !== 'stretch' && this.canReach(p, o)
        && (forced || (now >= p.socialRest && now >= o.socialRest)));
      // Bedtime: usually sleep together. Daytime naps: sometimes, otherwise nap alone.
      const keen = (p.cfg.personality === 'cuddly' ? 0.6 : p.cfg.personality === 'shy' ? 0.2 : 0.4) + (forced ? 0.3 : 0);
      if (sleepy && this.rand() < keen && (sleepy.floorId === p.floorId || p.away || this.leaveHome(p, sleepy))) {
        p.act = { kind: 'visit', friend: sleepy.cfg.id, label: `Going to cuddle with ${sleepy.cfg.name}` };
        return;
      }
    }
    if (p.away) { this.begin(p, nap, now); this.setAnim(p, 'fallAsleep', now); return; }
    if (f?.kind === 'home') {
      // Sharing a corner: curl up next to the others, never on top of them.
      const W = this.width(p, 'sleep');
      const spot = this.freeSpot(p, f, W);
      if (Math.abs(spot - p.x) > 8) {
        p.act = { kind: 'walk', target: spot, run: false, label: 'Finding a spot to nap', then: nap };
        return;
      }
    } else if (f && this.rand() < 0.6 && this.input.directive.autonomous) {
      const W = this.width(p, 'sleep');
      const corner = p.x - f.x0 < f.x1 - p.x ? f.x0 + W * 0.6 : f.x1 - W * 0.6;
      if (Math.abs(corner - p.x) > 30) {
        p.act = { kind: 'walk', target: corner, run: false, label: 'Looking for a cosy corner', then: nap };
        return;
      }
    }
    this.begin(p, nap, now);
    this.setAnim(p, 'fallAsleep', now);
  }

  /** The nearest place on a floor where a pet of width W does not overlap another pet. */
  private freeSpot(p: PetSim, f: Floor, W: number): number {
    const others = [...this.pets.values()].filter((o) => o !== p && o.floorId === f.id && this.visible(o))
      .map((o) => (o.act.kind === 'walk' && o.act.then?.kind === 'nap' ? o.act.target : o.x));
    const lo = f.x0 + W / 2, hi = f.x1 - W / 2;
    const free = (x: number) => others.every((ox) => Math.abs(ox - x) > W * 0.95);
    for (let d = 0; d < f.x1 - f.x0; d += 10) {
      for (const x of [p.x - d, p.x + d]) if (x >= lo && x <= hi && free(x)) return x;
    }
    return clamp(p.x, lo, hi);
  }

  private stepNap(p: PetSim, a: Extract<Activity, { kind: 'nap' }>, now: number) {
    if (a.phase === 'settle') {
      this.setAnim(p, 'fallAsleep', now);
      if (now > a.until) {
        a.phase = 'sleep';
        a.label = 'Sleeping';
        a.until = now + (a.forced ? Infinity : this.duration(25000, 60000));
        this.setAnim(p, 'sleep', now);
      }
    } else if (a.phase === 'sleep') {
      this.setAnim(p, 'sleep', now);
      if (a.forced && this.input.directive.force !== 'sleep') a.until = 0;
      if (!a.forced && this.input.directive.force === 'sleep') { a.forced = true; a.until = Infinity; }
      if (now > a.until) this.wake(p, now);
    } else if (a.phase === 'wake') {
      if (now > a.until) { a.phase = 'stretch'; a.label = 'Stretching'; a.until = now + 1800; this.setAnim(p, 'stretch', now); }
    } else if (now > a.until) {
      this.decide(p, now);
    }
  }

  private wake(p: PetSim, now: number) {
    p.act = { kind: 'nap', phase: 'wake', until: now + 1400, label: 'Waking up', forced: false };
    this.setAnim(p, 'wake', now);
  }

  private applyForce(p: PetSim, now: number) {
    const f = this.input.directive.force;
    if (p.act.kind === 'drag' || p.act.kind === 'jump' || p.act.kind === 'fall' || p.act.kind === 'task') return;
    if (f === 'sleep') return this.startNap(p, now, true);
    if (p.act.kind === 'nap' && p.act.forced) return this.wake(p, now);
    if (p.act.kind === 'pose' || p.act.kind === 'hold') this.decide(p, now);
  }

  // ------------------------------------------------------------ cursor play

  private canChase(p: PetSim) {
    const inp = this.input;
    return inp.chaseEnabled && inp.directive.allowChase && p.cfg.chaseCursor && inp.directive.force !== 'sleep';
  }

  private maybeStartChase(p: PetSim, dt: number, now: number) {
    const inp = this.input;
    if (!this.canChase(p) || now < p.chaseRest) return;
    if (!['pose', 'walk', 'hold'].includes(p.act.kind)) return;
    if (p.act.kind === 'hold' && !inp.directive.autonomous) return;
    if (now - inp.cursorMovedAt > 400) return;
    // Notice a moving cursor that is fairly close, in any direction.
    if (Math.hypot(inp.cursor.x - p.x, inp.cursor.y - p.y) > 650) return;
    // On average a playful pet joins in after ~8 s of nearby mouse movement.
    if (this.rand() > PERSONALITY[p.cfg.personality].chase * 0.14 * dt) return;
    this.startChase(p, now, this.duration(8000, 10000));
  }

  private startChase(p: PetSim, now: number, ms: number) {
    p.act = { kind: 'chase', until: now + ms, nextPounce: now + 1500, label: 'Chasing your cursor' };
    this.particle(p, 'exclaim', 800);
  }

  private stepChase(p: PetSim, a: Extract<Activity, { kind: 'chase' }>, f: Floor, dt: number, now: number) {
    const { cursor, cursorMovedAt } = this.input;
    if (now > a.until || now - cursorMovedAt > 3500) {
      p.chaseRest = now + 20000 + this.rand() * 25000;
      this.particle(p, 'heart', 1400);
      return this.pose(p, 'happy', now, 3000, 'Caught it!');
    }
    const homed = f.kind === 'home';
    // Cursor far below a window perch: hop down after it.
    if (!homed && f.kind === 'window' && cursor.y > p.y + 120) {
      const g = floorBelow(this.input.floors, cursor.x, p.y + 1);
      if (g) return this.jumpTo(p, clamp(cursor.x, g.x0 + 30, g.x1 - 30), g.y, now, 'Chasing your cursor', { ...a });
    }
    const W = this.width(p);
    const target = clamp(cursor.x, f.x0 + W / 2, f.x1 - W / 2);
    const dx = target - p.x;
    if (Math.abs(dx) > 26) {
      const run = Math.abs(dx) > 140;
      const speed = (run ? RUN : WALK * 1.4) * p.cfg.speed * (p.cfg.size / 96);
      const step = Math.min(Math.abs(dx), speed * dt);
      p.x += Math.sign(dx) * step;
      p.vx = Math.sign(dx) * speed;
      p.facing = dx < 0 ? 'left' : 'right';
      this.setAnim(p, run ? 'run' : 'walk', now);
      return;
    }
    p.vx = 0;
    p.facing = cursor.x < p.x ? 'left' : 'right';
    const above = p.y - cursor.y;
    // Cursor out of reach (past the end of the spot): sit and watch it.
    if (Math.abs(cursor.x - target) > 60 && !(above > 20 && above < 260)) {
      this.setAnim(p, Math.abs(above) > 60 ? 'lookUp' : 'sit', now);
      return;
    }
    if (now > a.nextPounce && above > 20 && above < 260 && this.rand() < 0.5) {
      a.nextPounce = now + 2200 + this.rand() * 2000;
      const tgt = homed ? null : floorBelow(this.input.floors.filter((x) => x.kind !== 'home'), cursor.x, cursor.y);
      if (tgt && tgt.y < p.y - 40 && tgt.y - cursor.y < 80) {
        return this.jumpTo(p, cursor.x, tgt.y, now, 'Pouncing', { ...a });
      }
      return this.jumpTo(p, clamp(p.x + (cursor.x - p.x) * 0.6, f.x0 + W / 2, f.x1 - W / 2), p.y, now, 'Pouncing', { ...a });
    }
    this.setAnim(p, above > 60 ? 'lookUp' : 'play', now);
  }

  // --------------------------------------------------------------- friends

  private pickFriend(p: PetSim): PetSim | null {
    const homed = !!this.homeFloorOf(p);
    const others = [...this.pets.values()].filter((o) =>
      o !== p && this.visible(o) && o.floorId && o.act.kind !== 'drag' && o.act.kind !== 'together' && o.act.kind !== 'visit' && o.act.kind !== 'task' &&
      !o.away && (!homed || this.canReach(p, o)));
    if (!others.length) return null;
    return others[Math.floor(this.rand() * others.length)];
  }

  private stepVisit(p: PetSim, a: Extract<Activity, { kind: 'visit' }>, f: Floor, dt: number, now: number) {
    const friend = this.pets.get(a.friend);
    if (!friend || !this.visible(friend) || friend.act.kind === 'drag' || friend.act.kind === 'together' || friend.act.kind === 'task') return this.decide(p, now);
    const ff0 = this.currentFloor(friend);
    const sameLevel = !!ff0 && Math.abs(ff0.y - f.y) < 1.5 && (p.away !== undefined || !!this.path(f.y, p.x, friend.x));
    if (friend.floorId !== p.floorId && !sameLevel) {
      if (!friend.floorId) return; // wait for them to land
      if (this.homeFloor(p)) return this.decide(p, now); // stays home
      const ff = this.currentFloor(friend);
      if (ff) return this.jumpTo(p, clamp(friend.x + (p.x < friend.x ? -40 : 40), ff.x0 + 20, ff.x1 - 20), ff.y, now, a.label, { ...a });
      return this.decide(p, now);
    }
    const gap = (this.width(p, 'sit') + this.width(friend, 'sit')) * 0.32;
    const side = p.x < friend.x ? -1 : 1;
    const target = clamp(friend.x + side * gap, f.x0 + 10, f.x1 - 10);
    const dx = target - p.x;
    if (Math.abs(dx) > 6) {
      // Far away: trot over. Close: walk the last bit.
      const run = Math.abs(dx) > 260;
      const speed = (run ? RUN * 0.8 : WALK * 1.2) * p.cfg.speed * (p.cfg.size / 96);
      p.x += Math.sign(dx) * Math.min(Math.abs(dx), speed * dt);
      p.vx = Math.sign(dx) * speed;
      p.facing = dx < 0 ? 'left' : 'right';
      this.setAnim(p, run ? 'run' : 'walk', now);
      return;
    }
    this.meet(p, friend, now);
  }

  private meet(p: PetSim, friend: PetSim, now: number) {
    const asleep = (friend.act.kind === 'nap' && (friend.act.phase === 'sleep' || friend.act.phase === 'settle'))
      || (p.act.kind === 'visit' && p.act.label.startsWith('Going to cuddle'));
    const ms = asleep ? this.duration(30000, 40000) : this.duration(6000, 4000);
    const pair = this.pairs.find((x) => x.pets.includes(p.pack.id) && x.pets.includes(friend.pack.id) && p.pack.id !== friend.pack.id);
    p.facing = p.x < friend.x ? 'right' : 'left';
    friend.facing = friend.x < p.x ? 'right' : 'left';
    const label = asleep ? `Cuddling with ${friend.cfg.name}` : `Saying hi to ${friend.cfg.name}`;
    p.act = { kind: 'together', friend: friend.cfg.id, until: now + ms, leader: true, asleep, label };
    friend.act = { kind: 'together', friend: p.cfg.id, until: now + ms, leader: false, asleep, label: asleep ? `Cuddling with ${p.cfg.name}` : `Saying hi to ${p.cfg.name}` };
    if (!pair) {
      this.setAnim(p, asleep ? 'sleep' : 'play', now);
      this.setAnim(friend, asleep ? 'sleep' : 'happy', now);
    } else {
      this.setAnim(p, asleep ? 'sleep' : 'happy', now);
      this.setAnim(friend, asleep ? 'sleep' : 'happy', now);
    }
    this.particle(p, 'heart', 1600);
    this.particle(friend, 'heart', 1800);
  }

  private socialGap(p: PetSim) {
    const k = p.cfg.personality === 'cuddly' ? 0.7 : p.cfg.personality === 'shy' ? 1.6 : 1;
    return (180000 + this.rand() * 300000) * k; // about 3 to 8 minutes
  }

  private endTogether(p: PetSim, now: number) {
    const a = p.act as Extract<Activity, { kind: 'together' }>;
    const friend = this.pets.get(a.friend);
    // The one who came to visit is the one who goes home; sometimes the other chases it: tag!
    const visitor = p.away ? p : friend?.away ? friend : null;
    // Then some time apart, each on its own (shy pets longer, cuddly ones less).
    for (const x of [p, friend]) if (x) x.socialRest = now + this.socialGap(x);
    const host = visitor === p ? friend : visitor ? p : null;
    const tag = !a.asleep && visitor && host && this.rand() < 0.6;
    if (tag) visitor!.away = { returning: false, tag: true };
    if (friend && friend.act.kind === 'together') {
      if (a.asleep) this.wake(friend, now); else this.decide(friend, now);
    }
    if (a.asleep) this.wake(p, now); else this.decide(p, now);
    if (tag) {
      const hf = this.currentFloor(host!);
      if (hf) {
        const W = this.width(host!);
        const dir = visitor!.x < host!.x ? -1 : 1;
        host!.act = {
          kind: 'walk', target: clamp(host!.x + dir * 240, hf.x0 + W / 2, hf.x1 - W / 2), run: true,
          label: `Chasing ${visitor!.cfg.name}`, then: { kind: 'pose', anim: 'play', until: 0, label: 'Playing' },
        };
        this.particle(host!, 'exclaim', 800);
      }
    }
  }

  // ------------------------------------------------------------ interaction

  poke(id: string, now: number) {
    const p = this.pets.get(id);
    if (!p) return;
    p.pokes = [...p.pokes.filter((t) => now - t < 2500), now];
    if (now - p.lastMeow > 900) {
      p.lastMeow = now;
      this.events.push({ petId: id, kind: 'meow' });
    }
    if (p.act.kind === 'task') {
      // Busy working: a pat is welcome, but the job goes on.
      this.particle(p, 'heart', 1200);
      return;
    }
    if (p.act.kind === 'nap' || p.anim === 'sleep') {
      this.particle(p, 'exclaim', 900);
      return this.wake(p, now);
    }
    if (p.act.kind === 'together') this.endTogether(p, now);
    if (p.pokes.length >= 4 && (p.cfg.personality === 'lazy' || p.cfg.personality === 'shy' || this.rand() < 0.3)) {
      // Enough! Run off.
      p.pokes = [];
      this.particle(p, 'anger', 1400);
      const f = this.currentFloor(p);
      if (f) return this.walk(p, p.x < (f.x0 + f.x1) / 2 ? f.x1 - 80 : f.x0 + 80, true, 'Grumpy, running off');
    }
    const r = this.rand();
    if (r < 0.35) {
      this.particle(p, 'heart', 1400);
      return this.jumpTo(p, p.x, p.y, now, 'Happy hop', { kind: 'pose', anim: 'happy', until: now + 4000, label: 'Purring' });
    }
    if (r < 0.6) {
      this.particle(p, 'heart', 1600);
      this.events.push({ petId: id, kind: 'purr' });
      return this.pose(p, 'happy', now, 4500, 'Purring');
    }
    if (r < 0.8) return this.pose(p, 'roll', now, 3400, 'Rolling over for belly rubs');
    this.particle(p, 'exclaim', 900);
    return this.pose(p, 'lookUp', now, 2200, 'Looking at you');
  }

  grab(id: string, cursor: { x: number; y: number }, now: number) {
    const p = this.pets.get(id);
    if (!p) return;
    if (p.act.kind === 'together') this.endTogether(p, now);
    if (p.act.kind === 'task') this.endTaskNow(p, p.act, now);
    p.act = { kind: 'drag', ox: p.x - cursor.x, oy: p.y - cursor.y, lastX: cursor.x, lastY: cursor.y, vx: 0, vy: 0, t0: now, moved: false, label: 'Being carried' };
    p.floorId = null;
  }

  private stepDrag(p: PetSim, a: Extract<Activity, { kind: 'drag' }>, now: number) {
    const c = this.input.cursor;
    const dx = c.x - a.lastX;
    const dy = c.y - a.lastY;
    if (Math.abs(c.x + a.ox - p.x) + Math.abs(c.y + a.oy - p.y) > 5) a.moved = true;
    a.vx = a.vx * 0.6 + dx * 60 * 0.4;
    a.vy = a.vy * 0.6 + dy * 60 * 0.4;
    a.lastX = c.x;
    a.lastY = c.y;
    if (a.moved) {
      // Held by the scruff: the pet hangs below the cursor.
      p.x = c.x;
      p.y = c.y + p.cfg.size * 0.95;
      this.setAnim(p, 'drag', now);
      p.rotation = clamp(-a.vx / 40, -20, 20);
    }
  }

  /**
   * Let go of a pet. With `stay`, it settles right where it was dropped and
   * the spot is returned so the caller can make it the pet's new home.
   */
  release(id: string, now: number, stay = false): { x: number; y: number } | null {
    const p = this.pets.get(id);
    if (!p || p.act.kind !== 'drag') return null;
    const a = p.act;
    p.rotation = 0;
    if (!a.moved && now - a.t0 < 500) {
      // It was a click, not a drag.
      const home = this.homeFloor(p);
      const f = home && Math.abs(home.y - p.y) < 4 ? home : floorBelow(this.input.floors.filter((x) => x.kind !== 'home'), p.x, p.y - 2, 3);
      if (f) { p.floorId = f.id; p.floorRel = p.x - f.x0; }
      this.pose(p, 'idle', now, 100, '');
      this.poke(id, now);
      return null;
    }
    if (stay) {
      p.away = undefined;
      p.vx = 0; p.vy = 0;
      p.floorId = `home:${id}`;
      this.particle(p, 'sparkle', 700);
      this.pose(p, 'sit', now, 2500, 'Likes this spot');
      return { x: Math.round(p.x), y: Math.round(p.y) };
    }
    p.vx = clamp(a.vx, -900, 900);
    p.vy = clamp(a.vy, -900, 600);
    p.act = { kind: 'fall', label: 'Dropping down' };
    this.setAnim(p, 'fall', now);
    return null;
  }

  command(id: string, cmd: PetCommand, now: number) {
    const p = this.pets.get(id);
    if (!p || p.act.kind === 'drag' || p.act.kind === 'task') return;
    if (p.act.kind === 'together') this.endTogether(p, now);
    const f = this.currentFloor(p);
    const W = this.width(p);
    const hold = (anim: AnimName, label: string) => {
      if (this.input.directive.autonomous) this.pose(p, anim, now, 8000, label);
      else { p.act = { kind: 'hold', anim, label }; this.setAnim(p, anim, now); }
    };
    if (!f && cmd !== 'sleep') return;
    switch (cmd) {
      case 'sit': return hold('sit', 'Sitting');
      case 'sleep': return this.startNap(p, now, !this.input.directive.autonomous);
      case 'wake': return this.wake(p, now);
      case 'walk': return this.walk(p, clamp(p.x + (this.rand() < 0.5 ? -1 : 1) * (200 + this.rand() * 300), f!.x0 + W, f!.x1 - W), false, 'Strolling');
      case 'run': return this.walk(p, p.x < (f!.x0 + f!.x1) / 2 ? f!.x1 - W : f!.x0 + W, true, 'Zooming across the screen');
      case 'play': return hold('play', 'Playing with its paws');
      case 'jump': return this.jumpTo(p, p.x, p.y, now, 'Jumping');
      case 'stretch': return this.pose(p, 'stretch', now, 1800, 'Stretching');
      case 'groom': return hold('groom', 'Grooming');
      case 'roll': return hold('roll', 'Rolling around');
      case 'lookAround': return hold('lookAround', 'Looking around');
      case 'chase': return this.startChase(p, now, 20000);
      case 'come': return this.walk(p, clamp(this.input.cursor.x, f!.x0 + W / 2, f!.x1 - W / 2), true, 'Coming to you');
      case 'purr': {
        this.particle(p, 'heart', 1600);
        this.events.push({ petId: id, kind: 'purr' });
        return hold('happy', 'Purring');
      }
      default:
    }
  }


  // ------------------------------------------------------- desktop cleaning

  /** Job events since the last call. */
  drainTaskEvents(): TaskEvent[] {
    const e = this.taskEvents;
    this.taskEvents = [];
    return e;
  }

  /** Can this pet take a job right now? */
  canWork(id: string): boolean {
    const p = this.pets.get(id);
    return !!p && this.visible(p) && p.act.kind !== 'drag' && p.act.kind !== 'task';
  }

  /** The job a pet is doing, if any. */
  taskOf(id: string): { id: string; phase: EnginePhase; result?: string } | null {
    const a = this.pets.get(id)?.act;
    return a?.kind === 'task' ? { id: a.plan.id, phase: a.phase, result: a.result } : null;
  }

  /** Shake its head at a file it may not touch (no job is started). */
  refuse(id: string, now: number) {
    const p = this.pets.get(id);
    if (!p || !this.visible(p) || p.act.kind === 'drag' || p.act.kind === 'task' || p.act.kind === 'jump' || p.act.kind === 'fall') return;
    if (p.act.kind === 'together') this.endTogether(p, now);
    this.particle(p, 'cross', 1500);
    this.events.push({ petId: id, kind: 'fail' });
    if (p.act.kind === 'nap') return this.wake(p, now);
    this.pose(p, 'lookAround', now, 1600, 'Not allowed to touch that');
  }

  /** Put the helmet on and go and get the file. */
  startTask(id: string, plan: TaskPlan, now: number): boolean {
    const p = this.pets.get(id);
    if (!p || !this.canWork(id)) return false;
    if (p.act.kind === 'together') this.endTogether(p, now);
    // Friends on their way over stop coming.
    for (const o of this.pets.values()) if (o.act.kind === 'visit' && o.act.friend === id) this.decide(o, now);
    p.rotation = 0;
    p.act = {
      kind: 'task', plan, phase: 'notice', until: now + 1100, label: 'Putting on the work helmet',
      start: { x: p.x, y: p.y, floorId: p.floorId, floorRel: p.floorRel }, since: now,
    };
    p.floorId = null;
    p.facing = plan.file.x < p.x ? 'left' : 'right';
    this.setAnim(p, 'lookUp', now);
    this.particle(p, 'exclaim', 1000);
    this.emitPhase(p, p.act);
    return true;
  }

  /** The main process moved the file (ok) or could not (with the reason shown elsewhere). */
  finishTask(taskId: string, ok: boolean, now: number) {
    const found = this.findTask(taskId);
    if (!found) return;
    const [p, a] = found;
    if (a.result) return;
    a.result = ok ? 'done' : 'failed';
    this.taskEvents.push({ id: a.plan.id, petId: p.cfg.id, kind: 'ended', result: a.result });
    if (ok) this.celebrate(p, a, now);
    else this.fail(p, a, now, a.phase === 'wait' ? a.plan.folder : 'mouth');
  }

  /**
   * Stop a job before the file is moved. With `instant` the pet is put back
   * where it was at once (it was hidden, or its screen went away).
   * Returns false when it is too late (the file is already being moved).
   */
  cancelTask(taskId: string, now: number, instant = false): boolean {
    const found = this.findTask(taskId);
    if (!found) return false;
    const [p, a] = found;
    if (a.result) {
      if (instant) this.endTaskNow(p, a, now);
      return true;
    }
    if (a.phase === 'wait') return false;
    a.result = 'cancelled';
    this.taskEvents.push({ id: a.plan.id, petId: p.cfg.id, kind: 'ended', result: 'cancelled' });
    if (instant) return this.endTaskNow(p, a, now), true;
    const holding = a.phase === 'toFolder' || a.phase === 'deliver' || (a.phase === 'pickup' && now > a.until - a.plan.pickupMs * 0.5);
    this.setPhase(p, a, 'cancelled', now, 1300, 'Okay, never mind');
    this.setAnim(p, 'sit', now);
    a.carry = holding ? { from: 'mouth', to: a.plan.file, t0: now, T: 700, size: a.plan.file.size } : undefined;
    return true;
  }

  private findTask(taskId: string): [PetSim, TaskActivity] | null {
    for (const p of this.pets.values()) if (p.act.kind === 'task' && p.act.plan.id === taskId) return [p, p.act];
    return null;
  }

  private emitPhase(p: PetSim, a: TaskActivity) {
    this.taskEvents.push({ id: a.plan.id, petId: p.cfg.id, kind: 'phase', phase: a.phase });
  }

  private setPhase(p: PetSim, a: TaskActivity, phase: EnginePhase, now: number, ms: number, label: string) {
    a.phase = phase;
    a.until = now + ms;
    a.label = label;
    this.emitPhase(p, a);
  }

  /** Where the pet stands to reach an icon: beside it, mouth level with it, on the side it comes from. */
  private standBy(p: PetSim, spot: { x: number; y: number; size: number }) {
    const W = this.width(p, 'walk');
    const xs = this.input.floors.map((f) => [f.x0, f.x1]).flat();
    const lo = Math.min(...xs) + W / 2, hi = Math.max(...xs) - W / 2;
    const gap = W * 0.42 + spot.size * 0.12;
    let side = p.x < spot.x ? -1 : 1;
    if (spot.x + side * gap < lo || spot.x + side * gap > hi) side = -side;
    return { x: clamp(spot.x + side * gap, lo, hi), y: spot.y + spot.size * 0.22 + p.cfg.size * 0.18, face: (side < 0 ? 'right' : 'left') as PetSim['facing'] };
  }

  /** Walk (or run) towards a point anywhere on the screen. True on arrival. */
  private moveTo(p: PetSim, a: TaskActivity, x: number, y: number, dt: number, now: number): boolean {
    const speed = (a.plan.run ? RUN : WALK * 1.25) * a.plan.speed * (p.cfg.size / 96);
    const dx = x - p.x, dy = y - p.y;
    const d = Math.hypot(dx, dy);
    const step = speed * dt;
    if (d <= Math.max(step, 0.5)) {
      p.x = x; p.y = y; p.vx = 0; p.vy = 0;
      return true;
    }
    p.x += (dx / d) * step;
    p.y += (dy / d) * step;
    p.vx = (dx / d) * speed;
    p.vy = (dy / d) * speed;
    if (Math.abs(dx) > 2) p.facing = dx < 0 ? 'left' : 'right';
    this.setAnim(p, a.plan.run ? 'run' : 'walk', now);
    return false;
  }

  private stepTask(p: PetSim, a: TaskActivity, dt: number, now: number) {
    const plan = a.plan;
    p.vx = 0; p.vy = 0;
    switch (a.phase) {
      case 'notice':
        if (now > a.until) this.setPhase(p, a, 'toFile', now, 0, `Going to get ${'the file'}`);
        return;
      case 'toFile': {
        const s = this.standBy(p, plan.file);
        if (this.moveTo(p, a, s.x, s.y, dt, now)) {
          p.facing = s.face;
          this.setPhase(p, a, 'pickup', now, plan.pickupMs, 'Picking it up');
          this.setAnim(p, 'groom', now);
          a.carry = { from: plan.file, to: 'mouth', t0: now + plan.pickupMs * 0.25, T: plan.pickupMs * 0.55, size: plan.file.size };
          this.events.push({ petId: p.cfg.id, kind: 'pickup' });
        }
        return;
      }
      case 'pickup':
        if (now > a.until) {
          a.carry = { from: 'mouth', to: 'mouth', t0: now, T: 1, size: plan.file.size };
          this.setPhase(p, a, 'toFolder', now, 0, 'Carrying it to its folder');
        }
        return;
      case 'toFolder': {
        const s = this.standBy(p, plan.folder);
        if (this.moveTo(p, a, s.x, s.y, dt, now)) {
          p.facing = s.face;
          this.setPhase(p, a, 'deliver', now, plan.deliverMs, 'Putting it in the folder');
          this.setAnim(p, 'sit', now);
          a.carry = { from: 'mouth', to: plan.folder, t0: now + plan.deliverMs * 0.15, T: plan.deliverMs * 0.6, size: plan.file.size, fade: true };
        }
        return;
      }
      case 'deliver':
        if (now > a.until) {
          a.carry = undefined;
          this.events.push({ petId: p.cfg.id, kind: 'drop' });
          // The real move happens now, in the main process; it answers with finishTask.
          this.setPhase(p, a, 'wait', now, 30000, 'Putting it away');
          this.taskEvents.push({ id: plan.id, petId: p.cfg.id, kind: 'arrived' });
        }
        return;
      case 'wait':
        this.setAnim(p, 'sit', now);
        if (now > a.until && !a.result) this.finishTask(plan.id, false, now);
        return;
      case 'celebrate':
        if (plan.celebration === 'hop' && a.baseY !== undefined) {
          const k = ((now - (a.until - plan.celebrateMs)) % 700) / 700;
          // Little bounces in its happy pose (upright frames, so the helmet stays on its head).
          p.y = a.baseY - Math.sin(k * Math.PI) * p.cfg.size * 0.18;
          this.setAnim(p, 'happy', now);
        }
        if (now > a.until) {
          if (a.baseY !== undefined) p.y = a.baseY;
          this.helmetOff(p, a, now);
        }
        return;
      case 'failed':
      case 'cancelled':
        if (now > a.until) { a.carry = undefined; this.helmetOff(p, a, now); }
        return;
      case 'helmetOff':
        if (now > a.until) this.setPhase(p, a, 'returning', now, 0, 'Going back');
        return;
      case 'returning': {
        const f = a.start.floorId ? this.input.floors.find((fl) => fl.id === a.start.floorId) : null;
        const tx = f ? clamp(f.x0 + a.start.floorRel, f.x0, f.x1) : a.start.x;
        const ty = f ? f.y : a.start.y;
        if (this.moveTo(p, a, tx, ty, dt, now)) this.backToNormal(p, a, now);
        return;
      }
    }
  }

  private celebrate(p: PetSim, a: TaskActivity, now: number) {
    const plan = a.plan;
    this.setPhase(p, a, 'celebrate', now, plan.celebrateMs, 'Job done!');
    this.particle(p, 'check', 1600);
    this.particle(p, 'heart', 1800);
    this.particle(p, 'sparkle', 900);
    this.events.push({ petId: p.cfg.id, kind: 'success' });
    if (plan.celebration === 'hop') a.baseY = p.y;
    else if (plan.celebration === 'roll') this.setAnim(p, 'roll', now);
    else { this.setAnim(p, 'happy', now); this.events.push({ petId: p.cfg.id, kind: 'purr' }); }
  }

  private fail(p: PetSim, a: TaskActivity, now: number, from: CarryPoint) {
    this.setPhase(p, a, 'failed', now, 1900, 'Could not put it away');
    this.setAnim(p, 'sit', now);
    this.particle(p, 'cross', 1700);
    this.events.push({ petId: p.cfg.id, kind: 'fail' });
    // The file stayed on the Desktop: its picture goes back there.
    a.carry = { from, to: a.plan.file, t0: now + 300, T: 800, size: a.plan.file.size };
  }

  private helmetOff(p: PetSim, a: TaskActivity, now: number) {
    a.off = now;
    this.setPhase(p, a, 'helmetOff', now, 800, 'Taking the helmet off');
    this.setAnim(p, 'idle', now);
  }

  /** Back on its floor, doing its own thing again. */
  private backToNormal(p: PetSim, a: TaskActivity, now: number) {
    const f = a.start.floorId ? this.input.floors.find((fl) => fl.id === a.start.floorId) : null;
    if (f && Math.abs(f.y - p.y) < 3) {
      p.floorId = f.id;
      p.floorRel = p.x - f.x0;
      this.pose(p, 'sit', now, 1500, 'Back to relaxing');
    } else {
      this.startFall(p, now);
    }
  }

  /** End a job at once (grabbed, hidden, screen gone): back to where it was, no animation. */
  private endTaskNow(p: PetSim, a: TaskActivity, now: number) {
    if (!a.result) {
      a.result = 'cancelled';
      this.taskEvents.push({ id: a.plan.id, petId: p.cfg.id, kind: 'ended', result: 'cancelled' });
    }
    p.x = a.start.x;
    p.y = a.start.y;
    p.vx = 0; p.vy = 0;
    p.floorId = a.start.floorId;
    p.floorRel = a.start.floorRel;
    this.pose(p, 'sit', now, 1200, '');
  }

  private workerView(a: TaskActivity): WorkerView {
    const marks: WorkerView['marks'] = [];
    const early = a.phase === 'notice' || a.phase === 'toFile' || a.phase === 'pickup';
    const beforeDrop = early || a.phase === 'toFolder' || a.phase === 'deliver';
    if (a.plan.file.estimated && early && !a.result) marks.push({ ...a.plan.file, label: 'file (estimated spot)' });
    if (a.plan.folder.estimated && beforeDrop && !a.result) marks.push({ ...a.plan.folder, label: 'folder (estimated spot)' });
    return { since: a.since, off: a.off, icon: a.plan.icon, carry: a.carry, marks };
  }

  private particle(p: PetSim, kind: Particle['kind'], life: number) {
    p.particles.push({ kind, born: this.input?.now ?? Date.now(), life, dx: (this.rand() - 0.5) * 24, dy: 0 });
  }

  // ------------------------------------------------------------- snapshot

  snapshot(now: number): PetSnapshot[] {
    const out: PetSnapshot[] = [];
    for (const p of this.pets.values()) {
      const a = p.act;
      let pairArt: string | undefined;
      let hiddenByPair = false;
      let x = p.x;
      if (a.kind === 'together') {
        const friend = this.pets.get(a.friend);
        const pair = friend && this.pairs.find((pp) => pp.pets.includes(p.pack.id) && pp.pets.includes(friend.pack.id) && p.pack.id !== friend.pack.id);
        if (friend && pair) {
          if (a.leader) { pairArt = a.asleep ? pair.asleep : pair.awake; x = (p.x + friend.x) / 2; }
          else hiddenByPair = true;
        }
      }
      out.push({
        id: p.cfg.id, packId: p.pack.id, name: p.cfg.name,
        x, y: p.y, vx: a.kind === 'walk' || a.kind === 'chase' || a.kind === 'fall' || a.kind === 'visit' || a.kind === 'task' ? p.vx : 0,
        vy: a.kind === 'fall' || a.kind === 'task' ? p.vy : 0,
        facing: p.facing, height: p.cfg.size, anim: p.anim, animStart: p.animStart,
        activity: a.label || 'Hanging out', visible: this.visible(p) && !hiddenByPair,
        sleeping: p.anim === 'sleep', speed: p.cfg.speed, rotation: p.rotation, opacity: 1,
        pairArt, hiddenByPair, particles: p.particles, t: now,
        worker: a.kind === 'task' ? this.workerView(a) : undefined,
      });
    }
    return out;
  }
}

function pick(w: Weights, rand: () => number): Choice {
  const entries = Object.entries(w) as Array<[Choice, number]>;
  const total = entries.reduce((s, [, v]) => s + Math.max(0, v), 0);
  let r = rand() * total;
  for (const [k, v] of entries) { r -= Math.max(0, v); if (r <= 0) return k; }
  return 'idle';
}

const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
