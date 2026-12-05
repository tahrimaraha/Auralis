import type { CleaningSettings } from './cleaning';
// Types shared by the Electron main process, the renderer pages and the
// browser extension bridge.

export type Facing = 'right' | 'left' | 'front';

export interface FrameRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Which way the drawing faces. The renderer mirrors it when needed. */
  facing: Facing;
}

/** Procedural movement the renderer layers on top of a pose. */
export type MotionKind =
  | 'none' | 'breathe' | 'purr' | 'gait' | 'gallop' | 'sleep' | 'settle'
  | 'stretch' | 'swat' | 'groom' | 'roll' | 'dangle';

export interface AnimationDef {
  frames: string[];
  fps: number;
  loop: boolean;
  motion: MotionKind;
  /** For one-shot animations: how long it lasts (ms) if not frames / fps. */
  duration?: number;
  /** Animation to switch to when a one-shot animation ends. */
  next?: AnimName;
  /**
   * For walk and run cycles drawn frame by frame: how far one loop of the
   * frames carries the pet, in pet heights. When the pet is moving, frames
   * follow the distance travelled instead of the clock, so paws don't slide.
   */
  stride?: number;
}

export const ANIMATIONS = [
  'idle', 'blink', 'sit', 'happy', 'walk', 'run', 'sleep', 'fallAsleep', 'wake',
  'jump', 'stretch', 'play', 'lookAround', 'lookUp', 'groom', 'roll', 'drag', 'fall',
] as const;
export type AnimName = (typeof ANIMATIONS)[number];

/** A pet's art: one atlas image plus the description of its frames. */
export interface PetPack {
  id: string;
  name: string;
  species: 'cat' | 'dog' | 'other';
  source: 'builtin' | 'template' | 'imported';
  atlas: string;
  /** Height of the sitting pose in atlas pixels. Pets are scaled from this. */
  baseHeight: number;
  frames: Record<string, FrameRect>;
  animations: Record<AnimName, AnimationDef>;
  traits?: string[];
  defaultPersonality?: Personality;
  palette?: string[];
  /** For template pets: the look used to generate the art. */
  look?: TemplateLook;
}

export interface TemplateLook {
  fur: string;
  secondary: string;
  belly: string;
  eye: string;
  nose: string;
  pattern: 'solid' | 'tabby' | 'tuxedo' | 'patches' | 'points';
  ears: 'pointy' | 'round' | 'floppy';
  build: 'slim' | 'normal' | 'chonky';
  collar?: string;
}

/** Art of two specific pets together, shown when they meet. */
export interface PairArt {
  pets: [string, string];
  awake: string;
  asleep: string;
  left: string;
}

export const PERSONALITIES = ['playful', 'lazy', 'curious', 'shy', 'energetic', 'cuddly'] as const;
export type Personality = (typeof PERSONALITIES)[number];

export type Placement = 'desktop' | 'browser' | 'both';

/** Where a pet or item lives on screen. 'roam' lets a pet wander every screen edge and window. */
export type HomeSpot = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'custom' | 'roam';

export interface Home {
  spot: HomeSpot;
  /** For 'custom': the spot the user dropped it on (global points; x = centre, y = feet). */
  x?: number;
  y?: number;
}

/** Optional hours when something is on screen. Outside them it is hidden. */
export interface VisibleHours {
  enabled: boolean;
  /** 0 = Sunday ... 6 = Saturday */
  days: number[];
  start: string; // "HH:MM"
  end: string; // "HH:MM", may wrap past midnight
}

export interface PetConfig {
  id: string;
  packId: string;
  name: string;
  personality: Personality;
  /** On-screen height of the sitting pose, in points. */
  size: number;
  /** Multiplies movement and animation speed. 0.5 to 2. */
  speed: number;
  placement: Placement;
  chaseCursor: boolean;
  enabled: boolean;
  /** Manually hidden from the tray, popup or right-click menu. */
  hidden: boolean;
  photos: string[];
  createdAt: number;
  lastPosition?: { x: number; y: number };
  /** Where the pet stays. Missing means bottom-right. */
  home?: Home;
  /** Old single sound; moved into `sounds` on load. */
  sound?: string;
  /** The pet's own sounds (in the sounds folder). One is picked at random when it is touched. */
  sounds?: PetSound[];
  hours?: VisibleHours;
}

export interface PetSound { file: string; name: string }

/** Plants, photos and ocean pictures that sit on the desktop. */
export interface SceneItem {
  id: string;
  kind: 'plant' | 'photo' | 'ocean';
  name: string;
  /** PNG file name in the items folder. */
  image: string;
  /** On-screen height in points. */
  size: number;
  /** Image width / height. */
  aspect: number;
  home: Home;
  enabled: boolean;
  /** Plants: how many butterflies visit. Ocean pictures: how many seagulls fly over. */
  butterflies: number;
  /** Photos and ocean pictures: the frame drawn around it (for ocean: sandy postcard, porthole, none). */
  frame: 'polaroid' | 'round' | 'none';
  hours?: VisibleHours;
  createdAt: number;
}

/** An item as the overlay draws it: resolved to a spot in global coordinates. */
export interface ItemView extends SceneItem { x: number; y: number }

export type ActivityMode = 'always' | 'scheduled' | 'focus' | 'sleep' | 'random' | 'manual';

export type BlockActivity = 'active' | 'walk' | 'play' | 'sleep' | 'hidden';

export interface ScheduleBlock {
  id: string;
  label: string;
  /** 0 = Sunday ... 6 = Saturday */
  days: number[];
  start: string; // "HH:MM"
  end: string; // "HH:MM", may be earlier than start to wrap past midnight
  activity: BlockActivity;
}

export interface Settings {
  onboarded: boolean;
  mode: ActivityMode;
  /** What the pets do in Scheduled mode outside every block. */
  outsideBlocks: 'hidden' | 'active' | 'sleep';
  schedule: ScheduleBlock[];
  focus: {
    behavior: 'sleep' | 'hide';
    /** App names that switch Focus Mode on when they are in front. */
    apps: string[];
    /** End of a manual focus session (epoch ms), or 0. */
    sessionUntil: number;
  };
  random: {
    activeMin: number; activeMax: number; // minutes visible
    restMin: number; restMax: number; // minutes hidden
  };
  /** 0.3 (calm) to 2 (busy): how often pets switch activity. */
  activityFrequency: number;
  chaseCursor: boolean;
  petsInteract: boolean;
  perchOnWindows: boolean;
  multiMonitor: boolean;
  launchAtLogin: boolean;
  /** All pets hidden until this time (epoch ms), Infinity-like 0 = not hidden. */
  hiddenUntil: number;
  allHidden: boolean;
  lowPower: boolean;
  /** What appears on screen. */
  show: { pets: boolean; plants: boolean; photos: boolean; ocean: boolean };
  /** The dashboard's colours. Missing means 'blossom'. */
  theme?: 'blossom' | 'ocean';
  sound: { enabled: boolean; volume: number };
  /** Pets stay wherever they are dropped. */
  stayWhereDropped: boolean;
  /** Desktop cleaning (missing in settings saved before it existed). */
  cleaning?: CleaningSettings;
}

/** What the scheduler wants the pets to do right now. */
export interface Directive {
  visible: boolean;
  force: 'none' | 'sleep' | 'walk' | 'play';
  autonomous: boolean;
  allowChase: boolean;
  reason: string;
}

export interface NextChange {
  label: string;
  at: number;
}

/** A pet as the engine simulates it, in global screen coordinates. */
/** A group of ready-made sounds (a folder in assets/sounds/library). */
export interface SoundGroup {
  name: string;
  sounds: PetSound[];
}

export interface PetSnapshot {
  id: string;
  packId: string;
  name: string;
  x: number; // centre
  y: number; // feet
  vx: number;
  vy: number;
  facing: 'left' | 'right';
  height: number;
  anim: AnimName;
  animStart: number;
  activity: string;
  visible: boolean;
  sleeping: boolean;
  speed: number;
  rotation: number;
  opacity: number;
  /** When two pets meet and have shared art, the leader draws both. */
  pairArt?: string;
  pairWidthScale?: number;
  hiddenByPair?: boolean;
  particles: Particle[];
  /** Set while the pet is doing a desktop-cleaning job. */
  worker?: WorkerView;
  t: number;
}

export interface Particle {
  kind: 'heart' | 'zzz' | 'sparkle' | 'exclaim' | 'note' | 'anger' | 'purr' | 'check' | 'cross';
  born: number;
  life: number;
  dx: number;
  dy: number;
}

export interface WorldFrame {
  pets: PetSnapshot[];
  t: number;
}

export interface AppStatus {
  directive: Directive;
  next: NextChange | null;
  frontApp: string | null;
  extensionSeen: number;
  nativeHostInstalled: boolean;
  helperRunning: boolean;
  extensionId: string;
}

export type PetCommand =
  | 'sit' | 'sleep' | 'wake' | 'walk' | 'run' | 'play' | 'jump' | 'stretch' | 'groom'
  | 'roll' | 'lookAround' | 'chase' | 'come' | 'hide' | 'show' | 'purr';

export interface AppState {
  settings: Settings;
  pets: PetConfig[];
  packs: PetPack[];
  items: SceneItem[];
}

/** Something the overlay should play. */
/** Voices ('meow', 'purr') use the pet's own or library sounds; the rest are short work sounds made on the fly. */
export interface SoundEvent { petId: string; kind: 'meow' | 'purr' | 'pickup' | 'drop' | 'success' | 'fail'; files?: string[] }

/** A screen point, or the pet's mouth (worked out by the renderer from the drawn frame). */
export type CarryPoint = { x: number; y: number } | 'mouth';

/** What the overlay draws on top of a pet doing a desktop-cleaning job. */
export interface WorkerView {
  /** When the helmet went on, and (once the job is over) when it comes off. */
  since: number;
  off?: number;
  /** The file's icon (an id the overlay was sent with overlay:taskIcon). */
  icon: string;
  carry?: { from: CarryPoint; to: CarryPoint; t0: number; T: number; size: number; fade?: boolean };
  /** Spots that are only estimates (the desktop did not say where the icon is): drawn as dashed outlines. */
  marks: Array<{ x: number; y: number; size: number; label: string }>;
}
