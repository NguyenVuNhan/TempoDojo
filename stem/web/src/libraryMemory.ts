import type { Song, WorkerState } from './types';

export type LibrarySnapshot = {
  songs: Song[] | null;
  worker: WorkerState;
  query: string;
  scrollY: number;
  openedId: string | null;
};

export type LibraryMemory = {
  get: () => LibrarySnapshot;
  saveSongs: (songs: Song[], worker: WorkerState) => void;
  saveQuery: (query: string) => void;
  saveScroll: (scrollY: number) => void;
  saveOpened: (id: string | null) => void;
  clear: () => void;
};

function emptySnapshot(): LibrarySnapshot {
  return { songs: null, worker: 'ok', query: '', scrollY: 0, openedId: null };
}

export function createLibraryMemory(): LibraryMemory {
  let state = emptySnapshot();

  return {
    get: () => state,
    saveSongs: (songs, worker) => {
      state = { ...state, songs, worker };
    },
    saveQuery: (query) => {
      state = { ...state, query };
    },
    saveScroll: (scrollY) => {
      state = { ...state, scrollY };
    },
    saveOpened: (openedId) => {
      state = { ...state, openedId };
    },
    clear: () => {
      state = emptySnapshot();
    },
  };
}
