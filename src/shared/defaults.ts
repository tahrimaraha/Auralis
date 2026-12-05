import type { PetConfig, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  onboarded: false,
  mode: 'always',
  outsideBlocks: 'active',
  schedule: [
    { id: 'morning-walk', label: 'Morning walk', days: [1, 2, 3, 4, 5], start: '09:00', end: '11:00', activity: 'walk' },
    { id: 'midday-nap', label: 'Midday nap', days: [1, 2, 3, 4, 5], start: '11:00', end: '13:00', activity: 'sleep' },
    { id: 'play-time', label: 'Play time', days: [0, 1, 2, 3, 4, 5, 6], start: '17:00', end: '18:00', activity: 'play' },
    { id: 'bedtime', label: 'Bedtime', days: [0, 1, 2, 3, 4, 5, 6], start: '23:00', end: '07:00', activity: 'sleep' },
  ],
  focus: {
    behavior: 'sleep',
    apps: ['zoom.us', 'Microsoft Teams', 'Keynote', 'Xcode'],
    sessionUntil: 0,
  },
  random: { activeMin: 5, activeMax: 20, restMin: 10, restMax: 40 },
  activityFrequency: 1,
  chaseCursor: true,
  petsInteract: true,
  perchOnWindows: false,
  multiMonitor: true,
  launchAtLogin: false,
  hiddenUntil: 0,
  allHidden: false,
  lowPower: false,
  show: { pets: true, plants: true, photos: true, ocean: true },
  theme: 'blossom',
  sound: { enabled: true, volume: 0.6 },
  stayWhereDropped: true,
};

export function builtinPet(packId: 'kiara' | 'eren'): PetConfig {
  const kiara = packId === 'kiara';
  return {
    id: packId,
    packId,
    name: kiara ? 'Kiara' : 'Eren',
    personality: kiara ? 'curious' : 'lazy',
    size: 96,
    speed: 1,
    placement: 'desktop',
    chaseCursor: kiara,
    enabled: true,
    hidden: false,
    photos: [],
    createdAt: Date.now(),
    home: { spot: 'bottom-right' },
  };
}
