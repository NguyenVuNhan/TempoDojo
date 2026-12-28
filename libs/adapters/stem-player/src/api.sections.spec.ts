import type { MySections, SectionChange, SectionsAnswer } from '@tempodojo/core-songlab';
import { AWAY, createStemApi } from './api';
import type { StemSong } from './contract';
import { StemError } from './contract';

const BASE_SONG: StemSong = {
  id: '0123456789abcdef',
  video: 'dQw4w9WgXcQ',
  title: 'Example Song',
  artist: 'Example Artist',
  status: 'ready',
  progress: 100,
  error: null,
  worker: 'ok',
  duration: 180,
  frames: 7_938_000,
  pieces: 30,
  shift: 0,
};

const VALID_SECTIONS: SectionsAnswer = {
  state: 'ready',
  run: 'run-1',
  list: [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 16.5, kind: 'verse', name: 'Soft' },
  ],
  drums: {
    changes: [16.5, 48.2],
    fills: [[14.5, 16.5]],
  },
  mine: null,
};

const VALID_MINE: MySections = {
  base: 'run-1',
  list: [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 18, kind: 'chorus' },
  ],
  checked: true,
  changedAt: 1_700_000_000_000,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function catchError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (err) {
    return err;
  }
}

describe('createStemApi sections handling', () => {
  it('returns a song without sections when STEM omits the field', async () => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(BASE_SONG));
    const api = createStemApi(ask);

    const song = await api.song(BASE_SONG.id);
    expect(song).toEqual(BASE_SONG);
    expect(song.sections).toBeUndefined();
  });

  it('keeps valid sections on song and add answers', async () => {
    const ready: SectionsAnswer = { ...VALID_SECTIONS, mine: VALID_MINE };
    const waiting: SectionsAnswer = {
      state: 'waiting',
      run: null,
      list: [],
      drums: { changes: [], fills: [] },
      mine: null,
    };
    const ask = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ ...BASE_SONG, sections: ready }))
      .mockResolvedValueOnce(jsonResponse({ ...BASE_SONG, sections: waiting }));
    const api = createStemApi(ask);

    expect((await api.song(BASE_SONG.id)).sections).toEqual(ready);
    expect((await api.add(BASE_SONG.video)).sections).toEqual(waiting);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['primitive', 'ready'],
    ['array', []],
    ['unknown state', { ...VALID_SECTIONS, state: 'done' }],
    ['bad run', { ...VALID_SECTIONS, run: 42 }],
    ['non-array list', { ...VALID_SECTIONS, list: {} }],
    ['unknown kind', { ...VALID_SECTIONS, list: [{ id: 's1', start: 0, kind: 'coda' }] }],
    ['negative start', { ...VALID_SECTIONS, list: [{ id: 's1', start: -1, kind: 'intro' }] }],
    ['empty id', { ...VALID_SECTIONS, list: [{ id: '', start: 0, kind: 'intro' }] }],
    ['non-string name', { ...VALID_SECTIONS, list: [{ id: 's1', start: 0, kind: 'intro', name: 7 }] }],
    ['missing drums', { ...VALID_SECTIONS, drums: undefined }],
    ['bad drum change', { ...VALID_SECTIONS, drums: { changes: ['10'], fills: [] } }],
    ['bad drum fill tuple', { ...VALID_SECTIONS, drums: { changes: [], fills: [[10]] } }],
    ['bad mine checked', { ...VALID_SECTIONS, mine: { ...VALID_MINE, checked: 'yes' } }],
    ['bad mine changedAt', { ...VALID_SECTIONS, mine: { ...VALID_MINE, changedAt: 'now' } }],
    ['bad mine list', { ...VALID_SECTIONS, mine: { ...VALID_MINE, list: [{ id: 's1', start: 0, kind: 'bad' }] } }],
  ])('drops malformed sections (%s) so the song still plays', async (_label, badSections) => {
    const ask = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ...BASE_SONG, sections: badSections }));
    const api = createStemApi(ask);

    const song = await api.song(BASE_SONG.id);
    expect(song.id).toBe(BASE_SONG.id);
    expect(song.status).toBe('ready');
    expect(song.sections).toBeUndefined();
    expect('sections' in song).toBe(false);
  });

  it('saveSections puts MySections and changes to /api/stem/songs/<id>/sections', async () => {
    const changes: SectionChange[] = [
      {
        id: 'c1',
        at: 1_700_000_000_000,
        base: 'run-1',
        op: 'move',
        before: [{ id: 's2', start: 16.5, kind: 'verse' }],
        after: [{ id: 's2', start: 18, kind: 'chorus' }],
      },
    ];
    const body = { ...VALID_MINE, changes };
    const ask = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ mine: VALID_MINE, kept: ['c1'] }));
    const api = createStemApi(ask);

    const result = await api.saveSections('a/b c', body);

    expect(result).toEqual({ mine: VALID_MINE, kept: ['c1'] });
    const [url, init] = ask.mock.calls[0];
    expect(url).toBe('/api/stem/songs/a%2Fb%20c/sections');
    expect(init?.method).toBe('PUT');
    expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual(body);
  });

  it('saveSections treats malformed success bodies as away', async () => {
    const ask = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ mine: VALID_MINE, kept: [1] }))
      .mockResolvedValueOnce(jsonResponse({ mine: null, kept: [] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const api = createStemApi(ask);
    const body = { ...VALID_MINE, changes: [] };

    for (let i = 0; i < 3; i++) {
      const err = await catchError(api.saveSections(BASE_SONG.id, body));
      expect(err).toBeInstanceOf(StemError);
      expect((err as StemError).kind).toBe('away');
      expect((err as StemError).message).toBe(AWAY);
    }
  });

  it('saveSections maps 401, 404, 422 and 502 errors like other calls', async () => {
    const ask = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ detail: 'Expired.' }, 401))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Song gone.' }, 404))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Too many parts.' }, 422))
      .mockResolvedValueOnce(jsonResponse({ detail: 'Bad gateway' }, 502));
    const api = createStemApi(ask);
    const body = { ...VALID_MINE, changes: [] };

    const expected: [StemError['kind'], string][] = [
      ['signed-out', 'Expired.'],
      ['gone', 'Song gone.'],
      ['refused', 'Too many parts.'],
      ['away', AWAY],
    ];

    for (const [kind, message] of expected) {
      const err = await catchError(api.saveSections(BASE_SONG.id, body));
      expect(err).toBeInstanceOf(StemError);
      expect((err as StemError).kind).toBe(kind);
      expect((err as StemError).message).toBe(message);
    }
  });
});
