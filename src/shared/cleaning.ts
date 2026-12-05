// Desktop cleaning: the pet tidies one Desktop file at a time, only when
// asked. Shared by the main process (which validates and moves files) and
// the dashboard (which shows the rules). No Node or Electron imports here.

export const CATEGORIES = ['documents', 'images', 'videos', 'audio', 'archives', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  documents: 'Documents',
  images: 'Images',
  videos: 'Videos',
  audio: 'Music & audio',
  archives: 'Archives',
  other: 'Everything else',
};

/** The folder name looked for on the Desktop when no rule is set yet. */
export const CATEGORY_FOLDER: Record<Category, string> = {
  documents: 'Documents',
  images: 'Images',
  videos: 'Videos',
  audio: 'Audio',
  archives: 'Archives',
  other: 'Other',
};

const EXT: Record<Exclude<Category, 'other'>, string[]> = {
  documents: ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'pages', 'xls', 'xlsx', 'ods', 'csv', 'numbers', 'ppt', 'pptx', 'odp', 'key', 'epub', 'tex', 'json', 'xml', 'html', 'htm'],
  images: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'svg', 'raw', 'cr2', 'nef', 'arw', 'dng', 'psd', 'ai', 'sketch', 'fig', 'ico'],
  videos: ['mp4', 'mov', 'm4v', 'avi', 'mkv', 'webm', 'wmv', 'flv', 'mpg', 'mpeg', '3gp'],
  audio: ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'oga', 'aiff', 'aif', 'wma', 'opus', 'mid', 'midi'],
  archives: ['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz', 'zst'],
};

/**
 * Never moved, on any system: programs, installers, scripts, shortcuts,
 * aliases, links, disk images and system files.
 */
export const BLOCKED_EXT = new Set([
  // Windows programs, installers, scripts, shortcuts
  'exe', 'msi', 'msix', 'msp', 'appx', 'appxbundle', 'bat', 'cmd', 'com', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'hta', 'scr', 'pif', 'cpl', 'msc', 'reg', 'lnk', 'url', 'appref-ms', 'sys', 'dll', 'drv', 'inf', 'gadget',
  // macOS apps, installers, scripts, aliases, links
  'app', 'pkg', 'mpkg', 'dmg', 'command', 'tool', 'workflow', 'action', 'scpt', 'scptd', 'applescript', 'terminal',
  'webloc', 'inetloc', 'fileloc', 'kext', 'plugin', 'prefpane', 'bundle', 'framework', 'dylib', 'saver', 'qlgenerator', 'mobileconfig',
  // Cross-platform scripts and executables
  'sh', 'bash', 'zsh', 'csh', 'ksh', 'fish', 'py', 'pyw', 'pl', 'rb', 'php', 'jar', 'so', 'bin', 'run', 'elf', 'out',
  // Disk images and system packages
  'iso', 'img', 'vhd', 'vhdx', 'apk', 'ipa', 'deb', 'rpm', 'appimage', 'desktop',
]);

/** File names that belong to the system, whatever their extension. */
export const BLOCKED_NAMES = new Set(['desktop.ini', 'thumbs.db', '.ds_store', 'icon\r', '.localized', 'ntuser.dat']);

export function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function categoryOf(name: string): Category {
  const e = extOf(name);
  for (const [cat, list] of Object.entries(EXT) as Array<[Category, string[]]>) if (list.includes(e)) return cat;
  return 'other';
}

/** "report.pdf" -> "report (2).pdf", the n-th free alternative. */
export function alternativeName(name: string, n: number): string {
  const i = name.lastIndexOf('.');
  return i > 0 ? `${name.slice(0, i)} (${n})${name.slice(i)}` : `${name} (${n})`;
}

export type CelebrationStyle = 'hop' | 'purr' | 'roll';

export interface CleaningSettings {
  /** Real Desktop files may be moved. Off until the user turns it on; until then only test files. */
  realFiles: boolean;
  /** The pet that does the job (the first one on screen when unset or hidden). */
  petId?: string;
  /** Multiplies the pet's walking speed during a job. */
  speed: number;
  run: boolean;
  pickupMs: number;
  deliverMs: number;
  celebrateMs: number;
  celebration: CelebrationStyle;
  sound: boolean;
  /** Destination folder for each kind of file (absolute paths). Unset: ask. */
  rules: Partial<Record<Category, string>>;
  /** Test mode: the dummy files Auralis created, and where they go. */
  testFiles: string[];
  testFolder?: string;
  /** macOS: the user was told that Finder will ask about Automation (for icon positions). */
  finderExplained?: boolean;
}

export const DEFAULT_CLEANING: CleaningSettings = {
  realFiles: false,
  speed: 1,
  run: false,
  pickupMs: 1200,
  deliverMs: 1300,
  celebrateMs: 2400,
  celebration: 'hop',
  sound: true,
  rules: {},
  testFiles: [],
};

export const TEST_PREFIX = 'Auralis Test - ';
export const TEST_FOLDER = 'Auralis Test Destination';

export type TaskPhase = 'notice' | 'toFile' | 'pickup' | 'toFolder' | 'deliver' | 'moving' | 'celebrate' | 'failed' | 'cancelled' | 'done';

/** A job in progress, as the dashboard shows it. */
export interface CleanTaskView {
  id: string;
  petId: string;
  petName: string;
  fileName: string;
  from: string;
  toFolder: string;
  newName: string;
  phase: TaskPhase;
  message: string;
  test: boolean;
  /** Whether the file's and folder's screen positions came from the desktop itself or are estimates. */
  filePosition: 'desktop' | 'estimated';
  folderPosition: 'desktop' | 'estimated';
}

export type MoveStatus = 'started' | 'moved' | 'failed' | 'cancelled' | 'interrupted';

export interface MoveRecord {
  id: string;
  time: number;
  original: string;
  destination: string;
  originalName: string;
  newName: string;
  status: MoveStatus;
  error?: string;
  undo: 'none' | 'done' | 'failed';
  undoTime?: number;
  undoError?: string;
  test: boolean;
  petName?: string;
}

export interface RuleView {
  category: Category;
  label: string;
  folder: string | null;
  ok: boolean;
  problem?: string;
  /** No rule yet, but this folder exists on the Desktop and will be suggested. */
  suggestion?: string;
}

export interface CleaningState {
  platform: 'darwin' | 'win32' | 'linux' | string;
  desktop: string;
  settings: CleaningSettings;
  rules: RuleView[];
  task: CleanTaskView | null;
  history: MoveRecord[];
  historyFile: string;
  integration: { kind: 'quick-action' | 'context-menu' | 'none'; installed: boolean; location: string; detail: string };
  shortcut: string;
  testFolder: string | null;
  testFiles: Array<{ path: string; name: string; present: boolean }>;
}
