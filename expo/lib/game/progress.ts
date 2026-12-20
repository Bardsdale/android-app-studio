// Which stages the player has finished, kept on the phone, and the stage they picked from the list.
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useSyncExternalStore } from "react";

import { STAGES } from "./sim";

const KEY = "topple.cleared";

type Progress = {
  /** False until the saved progress has been read. */
  loaded: boolean;
  /** The highest stage finished, 0 before the first. */
  cleared: number;
  /** The stage picked from the list, and a count that changes with every pick. */
  pick: { stage: number; id: number };
};

let state: Progress = { loaded: false, cleared: 0, pick: { stage: 0, id: 0 } };
const listeners = new Set<() => void>();

function set(next: Partial<Progress>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

let loading = false;
export function loadProgress() {
  if (loading) return;
  loading = true;
  AsyncStorage.getItem(KEY)
    .then((saved) => {
      const cleared = Math.max(0, Math.min(STAGES, Math.floor(Number(saved) || 0)));
      set({ loaded: true, cleared: Math.max(state.cleared, cleared) });
    })
    .catch(() => set({ loaded: true }));
}

/** A finished stage stays finished: the count only goes up. */
export function markCleared(stage: number) {
  if (stage <= state.cleared) return;
  set({ cleared: Math.min(STAGES, stage) });
  AsyncStorage.setItem(KEY, String(state.cleared)).catch(() => {});
}

export function pickStage(stage: number) {
  set({ pick: { stage, id: state.pick.id + 1 } });
}

export function useProgress(): Progress {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}
