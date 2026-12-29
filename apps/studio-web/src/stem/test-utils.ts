import type { SplitPlayer, SplitState, StemApi, StemSong } from '@tempodojo/stem-player';
import type { Mock } from 'vitest';
import { FakeVideoPlayer } from '../songs/test-utils';
import type { Stem } from './types';

export function stemSong(patch?: Partial<StemSong>): StemSong {
  return {
    id: '0123456789abcdef',
    video: 'dQw4w9WgXcQ',
    title: 'Never Gonna Give You Up',
    artist: 'Rick Astley',
    status: 'ready',
    progress: 100,
    error: null,
    worker: 'ok',
    duration: 240,
    frames: 240 * 44100,
    pieces: 48,
    shift: 0,
    ...patch,
  };
}

export function fakeStemApi(song = stemSong()): { [K in keyof StemApi]: Mock<StemApi[K]> } {
  return {
    activate: vi.fn<StemApi['activate']>().mockResolvedValue({ name: 'Max' }),
    me: vi.fn<StemApi['me']>().mockResolvedValue({ name: 'Max' }),
    deactivate: vi.fn<StemApi['deactivate']>().mockResolvedValue(undefined),
    add: vi.fn<StemApi['add']>().mockResolvedValue(song),
    song: vi.fn<StemApi['song']>().mockResolvedValue(song),
    remove: vi.fn<StemApi['remove']>().mockResolvedValue(undefined),
    used: vi.fn<StemApi['used']>().mockResolvedValue(undefined),
    sheet: vi.fn<StemApi['sheet']>().mockResolvedValue({
      state: 'waiting', run: null, hits: [], doubt: null, marks: [], marksAt: 0,
    }),
    saveMarks: vi.fn<StemApi['saveMarks']>().mockImplementation(async (_id, marks) => ({
      kept: marks.map((mark) => mark.id), marksAt: Date.now(),
    })),
    saveSections: vi.fn<StemApi['saveSections']>().mockImplementation(async (_id, body) => ({
      mine: { base: body.base, list: body.list, checked: body.checked, changedAt: body.changedAt },
      kept: body.changes.map((c) => c.id),
    })),
    pieceUrl: vi.fn<StemApi['pieceUrl']>((id, part, index) => `/api/stem/songs/${id}/${part}/${index}`),
  };
}

export function fakeStem(patch?: Partial<Stem>): Stem {
  return {
    access: { kind: 'on', name: 'Max' },
    api: fakeStemApi(),
    activate: vi.fn<Stem['activate']>().mockResolvedValue(undefined),
    turnOff: vi.fn<Stem['turnOff']>().mockResolvedValue(undefined),
    signedOut: vi.fn(),
    ...patch,
  };
}

export class FakeSplitPlayer extends FakeVideoPlayer implements SplitPlayer {
  private current: SplitState = {
    waiting: null,
    long: false,
    soundOnly: false,
    blocked: false,
    lost: null,
  };
  private states = new Set<(state: SplitState) => void>();
  private passes = new Set<() => void>();

  setLoop = vi.fn<SplitPlayer['setLoop']>();
  setDrums = vi.fn<SplitPlayer['setDrums']>();
  setLevels = vi.fn<SplitPlayer['setLevels']>();
  setClick = vi.fn<SplitPlayer['setClick']>();
  setDouble = vi.fn<SplitPlayer['setDouble']>();
  showPicture = vi.fn<SplitPlayer['showPicture']>();
  playWithoutPicture = vi.fn<SplitPlayer['playWithoutPicture']>();
  state = () => this.current;

  onState(cb: (state: SplitState) => void) {
    this.states.add(cb);
    return () => this.states.delete(cb);
  }

  emitState(patch: Partial<SplitState>) {
    this.current = { ...this.current, ...patch };
    this.states.forEach((cb) => cb(this.current));
  }

  onLoopPass(cb: () => void) {
    this.passes.add(cb);
    return () => this.passes.delete(cb);
  }

  emitLoopPass() {
    this.passes.forEach((cb) => cb());
  }
}
