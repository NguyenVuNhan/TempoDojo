import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildSheet,
  handPlaced,
  lastMark,
  steadyBars,
  swellsOf,
  unsteadyShare,
  withMarks,
  type DrumSheet,
  type SheetMark,
  type SheetNote,
} from '@tempodojo/core-drumsheet';
import { feltBeats, type Song } from '@tempodojo/core-songlab';
import { StemError, type StemSong } from '@tempodojo/stem-player';
import type { SheetRepository, StoredSheet } from '@tempodojo/storage';
import type { Stem } from './types';

export type NewMark = {
  [K in SheetMark['say']]: Omit<Extract<SheetMark, { say: K }>, 'id' | 'at' | 'base'>;
}[SheetMark['say']];

export interface SheetTools {
  writes: boolean;
  state: 'absent' | 'waiting' | 'none' | 'doubtful' | 'ready';
  doubt: 'soft' | 'few' | 'bars' | null;
  sheet: DrumSheet | null;
  /** Confirmed hits before the score rounds them to its inferred subdivisions. */
  corrections?: SheetNote[];
  /** Whether a note's time was chosen by a person, not taken from a draft hit. */
  byHand?: ReturnType<typeof handPlaced>;
  /** All hits before engraving, including drafts grouped into another field. */
  hits?: readonly Pick<SheetNote, 't' | 'kind'>[];
  marks: SheetMark[];
  /** Reconstruct a past correction from the same hits and timing. */
  sheetWith: (marks: SheetMark[]) => DrumSheet | null;
  grey: number;
  say(marks: NewMark[]): number | undefined;
  undo(): void;
  canUndo: boolean;
  look(): void;
}

const MAX_STEPS = 20;
const MAX_BATCH = 50;
const MAX_BODY_BYTES = 15_000;
const encoder = new TextEncoder();

function batchOf(unsent: SheetMark[], writes: boolean): SheetMark[] {
  const marks = unsent.slice(0, MAX_BATCH);
  // A downgraded server refuses the entire batch. Keep new statements queued in order.
  if (!writes) {
    const first = marks.findIndex(mark => mark.say === 'swell' || 'also' in mark || 'signs' in mark);
    if (first >= 0) marks.splice(first);
  }
  while (marks.length && encoder.encode(JSON.stringify({ marks })).length >= MAX_BODY_BYTES) {
    marks.pop();
  }
  return marks;
}

function allMarks(row: StoredSheet): SheetMark[] {
  return [...row.answer.marks, ...row.unsent];
}

/** Limit the original steps before resolving undos, so closing never replenishes the stack. */
function lastStep(marks: SheetMark[]): SheetMark[] {
  const steps = new Set(marks.filter(m => m.say !== 'undo').map(m => m.at));
  const oldest = [...steps].sort((a, b) => b - a).slice(0, MAX_STEPS).at(-1);
  if (oldest === undefined) return [];
  const recent = marks.filter(m => m.at >= oldest);
  const last = lastMark(recent);
  if (!last) return [];

  // Another device may have taken back only part of this step, or undone an undo.
  const undone = new Set<string>();
  const active = new Map<string, SheetMark>();
  recent.sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  for (const mark of recent) {
    if (mark.at < last.at) break;
    if (undone.has(mark.id)) continue;
    if (mark.say === 'undo') undone.add(mark.of);
    else active.set(mark.id, mark);
  }
  return [...active.values()];
}

function draw(row: StoredSheet | undefined, double: boolean): Omit<SheetTools, 'say' | 'undo' | 'look'> {
  const writes = (row?.answer.writes ?? 0) >= 2;
  const empty = { writes, sheet: null, marks: [], sheetWith: () => null, grey: 0, doubt: null, canUndo: false };
  if (!row) return { ...empty, state: 'absent' };
  const { answer, beats, duration } = row;
  if (answer.state !== 'ready') return { ...empty, state: answer.state };
  const bars = steadyBars(feltBeats(beats, double), duration);
  if (!bars) return { ...empty, state: 'none' };
  const marks = allMarks(row);
  const notes = withMarks(answer.hits, marks);
  const sheetWith = (history: SheetMark[]) => ({
    ...buildSheet(history === marks ? notes : withMarks(answer.hits, history), bars, answer.hits),
    swells: swellsOf(history),
  });
  const sheet = sheetWith(marks);
  const corrections = notes.filter(note => note.said).map(({ t, kind, also, signs }) =>
    ({ t, kind, also, signs, sure: true }));
  const doubt = answer.doubt ?? (unsteadyShare(bars) > 0.2 ? 'bars' : null);
  let grey = 0;
  for (const bar of sheet.bars) {
    for (const beat of bar.beats) {
      for (const place of beat.places) {
        for (const note of place.notes) if (!note.sure) grey++;
      }
    }
  }
  return { writes, state: doubt ? 'doubtful' : 'ready', doubt, sheet, corrections, byHand: handPlaced(answer.hits), hits: notes, marks, sheetWith, grey, canUndo: !!lastStep(marks).length };
}

// Marks are append-only. A GET already in flight can be missing the latest PUT.
function mergeMarks(incoming: SheetMark[], previous: SheetMark[]): SheetMark[] {
  const ids = new Set(incoming.map(m => m.id));
  return [...incoming, ...previous.filter(m => !ids.has(m.id))];
}

/** One open song. Late receipts still go to its repository, never the next song's screen. */
function openSheet(
  songId: string,
  stemId: string,
  stem: Stem,
  sheets: SheetRepository,
  show: (row: StoredSheet | undefined) => void,
) {
  let row: StoredSheet | undefined;
  let closed = false;
  let request = 0;
  let lastLook = -Infinity;
  let sending = false;
  let signedOut = false;
  let needsUpgrade = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cached = sheets.get(songId).catch(() => undefined).then(stored => {
    row = stored;
    needsUpgrade = !!stored && stored.format !== 2;
    if (!closed) show(row);
  });

  function change(update: (now: StoredSheet | undefined) => StoredSheet | undefined) {
    row = update(row);
    if (!closed) show(row);
    void sheets.update(songId, update).catch(() => undefined);
  }

  function failed(error: unknown) {
    if (!closed && error instanceof StemError && error.kind === 'signed-out') {
      signedOut = true;
      stem.signedOut();
    }
  }

  async function flush() {
    if (signedOut || stem.access.kind !== 'on' || sending) return;
    sending = true;
    try {
      while (row?.unsent.length) {
        const batch = batchOf(row.unsent, (row.answer.writes ?? 0) >= 2);
        if (!batch.length) break;
        const { kept } = await stem.api.saveMarks(stemId, batch);
        const accepted = batch.filter(mark => kept.includes(mark.id));
        if (!accepted.length) break;
        const ids = new Set(accepted.map(mark => mark.id));
        // marksAt describes the last complete GET. A receipt can include another phone's changes.
        change(now => now && ({
          ...now,
          answer: { ...now.answer, marks: mergeMarks(now.answer.marks, accepted) },
          unsent: now.unsent.filter(mark => !ids.has(mark.id)),
        }));
        if (accepted.length < batch.length || timer !== undefined) break;
      }
    } catch (error) {
      failed(error);
    } finally {
      sending = false;
    }
  }

  function sendNow() {
    clearTimeout(timer);
    timer = undefined;
    void flush();
  }

  function say(marks: NewMark[]) {
    const base = row?.answer.run;
    if (closed || !row || !base || !marks.length) return;
    const at = allMarks(row).reduce((max, m) => Math.max(max, m.at + 1), Date.now());
    // withMarks breaks ties at the same time by id. Keep removals before
    // replacements, including after another phone fetches the step.
    const ids = marks.map(() => crypto.randomUUID()).sort();
    const added = marks.map((mark, i) => ({ ...mark, id: ids[i], at, base }));
    change(now => now && ({ ...now, unsent: [...now.unsent, ...added] }));
    clearTimeout(timer);
    timer = setTimeout(sendNow, 2_000);
    return at;
  }

  function undo() {
    if (!row) return;
    say(lastStep(allMarks(row)).map(mark => ({ say: 'undo', of: mark.id, bar: mark.bar })));
  }

  async function refresh(loaded: StemSong | null) {
    const ticket = ++request;
    await cached;
    if (closed || signedOut || ticket !== request || stem.access.kind !== 'on') return;
    try {
      const song = loaded ?? await stem.api.song(stemId);
      if (closed || ticket !== request || song.id !== stemId || song.status !== 'ready') return;
      const news = song.sheet;
      const current = row?.answer;
      // News advertises what this server accepts even when the draft has not changed.
      if (current && current.writes !== news?.writes && (!needsUpgrade || (news?.writes ?? 0) < 2)) {
        change(now => now && { ...now, answer: { ...now.answer, writes: news?.writes } });
      }
      const timing = song.beats?.length && song.duration > 0
        ? { beats: song.beats, duration: song.duration }
        : null;
      if (news && (needsUpgrade || news.run !== (current?.run ?? null) || news.marksAt > (current?.marksAt ?? 0))) {
        const answer = await stem.api.sheet(stemId);
        if (closed || ticket !== request) return;
        needsUpgrade = false;
        change(now => ({
          songId,
          format: 2,
          answer: {
            ...answer,
            // During a rollout the two requests may reach different versions.
            ...((news.writes ?? 0) < 2 && answer.writes !== undefined && { writes: news.writes }),
            marks: mergeMarks(answer.marks, now?.answer.marks ?? []),
          },
          unsent: now?.unsent ?? [],
          beats: timing?.beats ?? now?.beats ?? [],
          duration: timing?.duration ?? now?.duration ?? 0,
        }));
      } else if (!current && news) {
        change(now => now ?? {
          songId,
          answer: { ...news, hits: [], marks: [], doubt: null },
          unsent: [],
          beats: timing?.beats ?? [],
          duration: timing?.duration ?? 0,
        });
      } else if (row) {
        // Waiting can become none without a run. Avoid rewriting all hits on every visit.
        const state = news?.state ?? row.answer.state;
        const changed = timing && (row.duration !== timing.duration ||
          row.beats.length !== timing.beats.length ||
          row.beats.some(([t, down], i) => t !== timing.beats[i][0] || down !== timing.beats[i][1]));
        if (changed || state !== row.answer.state) {
          change(now => now && { ...now, ...timing, answer: { ...now.answer, state } });
        }
      }
    } catch (error) {
      failed(error);
    } finally {
      if (!closed && ticket === request && timer === undefined) void flush();
    }
  }

  function look() {
    if (row?.answer.state !== 'waiting' || Date.now() - lastLook < 30_000) return;
    lastLook = Date.now();
    void refresh(null);
  }

  function online() {
    void refresh(null);
  }

  function visibility() {
    if (document.visibilityState === 'hidden') sendNow();
  }

  window.addEventListener('online', online);
  window.addEventListener('pagehide', sendNow);
  document.addEventListener('visibilitychange', visibility);
  function close() {
    closed = true;
    window.removeEventListener('online', online);
    window.removeEventListener('pagehide', sendNow);
    document.removeEventListener('visibilitychange', visibility);
    sendNow();
  }
  return { say, undo, look, refresh, close };
}

export function useDrumSheet(
  song: Song,
  stem: Stem,
  loaded: StemSong | null,
  double: boolean,
  sheets: SheetRepository,
): SheetTools {
  const [row, setRow] = useState<StoredSheet>();
  const active = useRef<ReturnType<typeof openSheet> | null>(null);
  const stemId = song.stem?.id;
  const { access, api, signedOut } = stem;

  useEffect(() => {
    setRow(undefined);
    if (!stemId) return;
    const session = openSheet(song.id, stemId, stem, sheets, setRow);
    active.current = session;
    return () => {
      active.current = null;
      session.close();
    };
  }, [song.id, stemId, sheets, api, access.kind, signedOut]);

  useEffect(() => {
    void active.current?.refresh(loaded);
  }, [song.id, stemId, sheets, api, access.kind, signedOut, loaded]);

  const tools = useMemo(() => ({
    say: (marks: NewMark[]) => active.current?.say(marks),
    undo: () => active.current?.undo(),
    look: () => active.current?.look(),
  }), []);
  const view = useMemo(() => draw(row?.songId === song.id ? row : undefined, double), [row, song.id, double]);
  return { ...view, ...tools };
}
