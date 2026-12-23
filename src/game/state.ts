import { BONUS_STAMPS, DELIVERY_STOPS, LandmarkDef } from './planet';

export type GameMode = 'title' | 'playing' | 'paused' | 'gameover';

export type TimeMood = 'auto' | 'morning' | 'golden' | 'sunset';

export interface CourierOutfit {
  id: string;
  name: string;
  jacketColor: string;
  backpackColor: string;
  bootsColor: string;
  pantsColor: string;
}

export const COURIER_OUTFITS: CourierOutfit[] = [
  {
    id: 'orange',
    name: 'Classic Orange',
    jacketColor: '#df6b3c',
    backpackColor: '#ba4438',
    bootsColor: '#d89d35',
    pantsColor: '#1f2428',
  },
  {
    id: 'teal',
    name: 'Harbor Teal',
    jacketColor: '#48a69d',
    backpackColor: '#cf5e42',
    bootsColor: '#e8b954',
    pantsColor: '#212b30',
  },
  {
    id: 'mustard',
    name: 'Dock Mustard',
    jacketColor: '#dba041',
    backpackColor: '#37586c',
    bootsColor: '#c95338',
    pantsColor: '#22252a',
  },
];

export interface ActiveDialogue {
  npcName: string;
  npcRole: string;
  landmarkName: string;
  parcelTitle: string;
  emoji: string;
  lines: [string, string];
}

export interface GameState {
  mode: GameMode;
  deliveredIds: string[];
  collectedStampIds: string[];
  wavesShared: number;
  elapsedSeconds: number;
  victoryTimeSeconds: number | null;
  victorySeen: boolean;
  freeExploreAfterWin: boolean;
  activeDialogue: ActiveDialogue | null;
  muted: boolean;
  timeMood: TimeMood;
  outfitIndex: number;
}

export const TOTAL_DELIVERIES = DELIVERY_STOPS.length;
export const TOTAL_STAMPS = BONUS_STAMPS.length;

export function createInitialGameState(autostart = false): GameState {
  return {
    mode: autostart ? 'playing' : 'title',
    deliveredIds: [],
    collectedStampIds: [],
    wavesShared: 0,
    elapsedSeconds: 0,
    victoryTimeSeconds: null,
    victorySeen: false,
    freeExploreAfterWin: false,
    activeDialogue: null,
    muted: false,
    timeMood: 'auto',
    outfitIndex: 0,
  };
}

export function cycleOutfitIndex(current: number): number {
  return (current + 1) % COURIER_OUTFITS.length;
}

export function getDeliveredCount(state: GameState): number {
  return state.deliveredIds.length;
}

export function getStampCount(state: GameState): number {
  return state.collectedStampIds.length;
}

export function isDelivered(state: GameState, stopId: string): boolean {
  return state.deliveredIds.includes(stopId);
}

/** Returns the next undelivered landmark stop in curated route order, or null if all done. */
export function getNextPendingStop(state: GameState): LandmarkDef | null {
  for (let i = 0; i < DELIVERY_STOPS.length; i++) {
    const stop = DELIVERY_STOPS[i];
    if (!state.deliveredIds.includes(stop.id)) return stop;
  }
  return null;
}

/** Delivers the parcel for `stopId`, returning updated state and whether it was a new delivery. */
export function deliverParcel(
  state: GameState,
  stopId: string,
): { state: GameState; deliveredNow: boolean; justWon: boolean; stop: LandmarkDef | null } {
  const stop = DELIVERY_STOPS.find((s) => s.id === stopId) ?? null;
  if (!stop || state.deliveredIds.includes(stopId)) {
    return { state, deliveredNow: false, justWon: false, stop };
  }

  const deliveredIds = [...state.deliveredIds, stopId];
  const allDone = deliveredIds.length >= TOTAL_DELIVERIES;
  const justWon = allDone && !state.victorySeen;

  return {
    deliveredNow: true,
    justWon,
    stop,
    state: {
      ...state,
      deliveredIds,
      victoryTimeSeconds: justWon ? state.elapsedSeconds : state.victoryTimeSeconds,
      victorySeen: state.victorySeen || allDone,
      activeDialogue: {
        npcName: stop.npcName,
        npcRole: stop.npcRole,
        landmarkName: stop.name,
        parcelTitle: stop.parcelTitle,
        emoji: stop.greetingEmoji,
        lines: stop.dialogue,
      },
    },
  };
}

export function collectStamp(
  state: GameState,
  stampId: string,
): { state: GameState; collectedNow: boolean } {
  if (state.collectedStampIds.includes(stampId)) {
    return { state, collectedNow: false };
  }
  const exists = BONUS_STAMPS.some((s) => s.id === stampId);
  if (!exists) return { state, collectedNow: false };
  return {
    collectedNow: true,
    state: {
      ...state,
      collectedStampIds: [...state.collectedStampIds, stampId],
    },
  };
}

/**
 * Returns sun progression in [0, 1] where:
 *   0.0 = crisp bright morning
 *   0.5 = warm golden afternoon
 *   1.0 = cozy honey-rose sunset & glowing windows
 */
export function getDayProgress(state: GameState): number {
  if (state.timeMood === 'morning') return 0.08;
  if (state.timeMood === 'golden') return 0.5;
  if (state.timeMood === 'sunset') return 0.94;
  return Math.min(1, state.deliveredIds.length / TOTAL_DELIVERIES);
}

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
