/// <reference types="vite/client" />
import type { PetVerseApi } from '../preload';

declare global {
  interface Window { petverse: PetVerseApi }
}
