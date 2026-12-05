import { useEffect, useState } from 'react';
import type { AppState, AppStatus, PetSnapshot } from '../../shared/types';

export const api = window.petverse;

export function useAppState(): AppState | null {
  const [s, set] = useState<AppState | null>(null);
  useEffect(() => {
    api.getState().then(set);
    return api.onState(set);
  }, []);
  return s;
}

export function useStatus(): AppStatus | null {
  const [s, set] = useState<AppStatus | null>(null);
  useEffect(() => {
    api.getStatus().then(set);
    const off = api.onStatus(set);
    const t = setInterval(() => api.getStatus().then(set), 5000);
    return () => { off(); clearInterval(t); };
  }, []);
  return s;
}

export function useWorld(): Map<string, PetSnapshot> {
  const [m, set] = useState(new Map<string, PetSnapshot>());
  useEffect(() => api.onWorld((w) => set(new Map(w.pets.map((p) => [p.id, p])))), []);
  return m;
}

export function timeLabel(ms: number) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function relDay(ms: number) {
  const d = new Date(ms), now = new Date();
  const days = Math.round((new Date(d.toDateString()).getTime() - new Date(now.toDateString()).getTime()) / 86400000);
  if (days === 0) return `today at ${timeLabel(ms)}`;
  if (days === 1) return `tomorrow at ${timeLabel(ms)}`;
  return `${d.toLocaleDateString([], { weekday: 'long' })} at ${timeLabel(ms)}`;
}

export const uid = () => Math.random().toString(36).slice(2, 9);
