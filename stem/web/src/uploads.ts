import { api, SignedOut } from './api';
import { isRefusalMessage, refusal } from './songFiles';
import type { Song } from './types';

type Upload = {
  id: number;
  name: string;
  percent: number;
  error: string | null;
  canRetry: boolean;
};

export function createUploads() {
  let nextId = 1;
  let snapshot: Upload[] = [];
  const files = new Map<number, File>();
  const running = new Map<number, AbortController>();
  const listeners = new Set<() => void>();
  const finished = new Set<(song: Song) => void>();

  const publish = (next: Upload[]) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const remove = (id: number) => {
    const request = running.get(id);
    running.delete(id);
    files.delete(id);
    request?.abort();
    publish(snapshot.filter((upload) => upload.id !== id));
  };

  const start = async (id: number, file: File, initial: Upload[]) => {
    const request = new AbortController();
    running.set(id, request);
    publish(initial);
    if (running.get(id) !== request) return;
    let song: Song;
    try {
      song = await api.addSong(file, (fraction) => {
        if (running.get(id) !== request || !Number.isFinite(fraction)) return;
        const percent = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
        publish(snapshot.map((upload) => upload.id === id ? { ...upload, percent } : upload));
      }, request.signal);
    } catch (err: unknown) {
      if (running.get(id) !== request) return;
      running.delete(id);
      if (err instanceof SignedOut) {
        remove(id);
      } else {
        const error = err instanceof Error && err.message ? err.message : `Could not upload "${file.name}".`;
        const canRetry = !isRefusalMessage(error);
        if (!canRetry) files.delete(id);
        publish(snapshot.map((upload) => upload.id === id ? { ...upload, error, canRetry } : upload));
      }
      return;
    }
    if (running.get(id) !== request) return;
    running.delete(id);
    remove(id);
    for (const listener of finished) listener(song);
  };

  return {
    getSnapshot: (): readonly Upload[] => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    onFinished(listener: (song: Song) => void) {
      finished.add(listener);
      return () => { finished.delete(listener); };
    },
    add(list: FileList | File[]) {
      for (const file of Array.from(list)) {
        const id = nextId++;
        const rejected = refusal(file);
        if (rejected) {
          publish([...snapshot, { id, name: file.name, percent: 0, error: rejected, canRetry: false }]);
          continue;
        }
        files.set(id, file);
        void start(id, file, [...snapshot, { id, name: file.name, percent: 0, error: null, canRetry: true }]);
      }
    },
    cancel(id: number) {
      if (running.has(id)) remove(id);
    },
    retry(id: number) {
      const file = files.get(id);
      const row = snapshot.find((upload) => upload.id === id);
      if (!file || !row || !row.canRetry || running.has(id)) return;
      const next = snapshot.map((upload) =>
        upload.id === id ? { ...upload, percent: 0, error: null, canRetry: true } : upload,
      );
      void start(id, file, next);
    },
    dismiss(id: number) {
      if (snapshot.some((upload) => upload.id === id) && !running.has(id)) remove(id);
    },
    clear() {
      const requests = [...running.values()];
      running.clear();
      files.clear();
      for (const request of requests) request.abort();
      if (snapshot.length) publish([]);
    },
  };
}

export type Uploads = ReturnType<typeof createUploads>;
