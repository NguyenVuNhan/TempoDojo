import { familyOf, type Hit, type SheetAnswer, type SheetMark, type SheetNews, type Sign } from '@tempodojo/core-drumsheet';
import type {
  DrumMarks,
  FoundSection,
  MySections,
  SectionKind,
  SectionsAnswer,
} from '@tempodojo/core-songlab';
import type { StemApi, StemSong } from './contract';
import { StemError } from './contract';

export const AWAY = "STEM can't be reached right now.";

const BASE = '/api/stem';
const DEFAULT_LIMIT_MS = 25_000;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 5_000];
const SECTION_KINDS = new Set<SectionKind>([
  'intro',
  'verse',
  'prechorus',
  'chorus',
  'bridge',
  'solo',
  'inst',
  'break',
  'outro',
  'other',
]);
const SECTION_STATES = new Set<SectionsAnswer['state']>(['waiting', 'ready', 'none']);

function away(): StemError {
  return new StemError('away', AWAY);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseFoundSection(value: unknown): FoundSection | null {
  if (!isObject(value)) return null;
  if (typeof value.id !== 'string' || value.id.length === 0) return null;
  if (!isFiniteNumber(value.start) || value.start < 0) return null;
  if (typeof value.kind !== 'string' || !SECTION_KINDS.has(value.kind as SectionKind)) return null;
  if (value.name !== undefined && typeof value.name !== 'string') return null;

  const section: FoundSection = {
    id: value.id,
    start: value.start,
    kind: value.kind as SectionKind,
  };
  if (value.name !== undefined) section.name = value.name;
  return section;
}

function parseFoundList(value: unknown): FoundSection[] | null {
  if (!Array.isArray(value)) return null;
  const list: FoundSection[] = [];
  for (const item of value) {
    const parsed = parseFoundSection(item);
    if (!parsed) return null;
    list.push(parsed);
  }
  return list;
}

function parseDrumMarks(value: unknown): DrumMarks | null {
  if (!isObject(value)) return null;
  if (!Array.isArray(value.changes) || !value.changes.every(isFiniteNumber)) return null;
  if (!Array.isArray(value.fills)) return null;
  const fills: [number, number][] = [];
  for (const item of value.fills) {
    if (!Array.isArray(item) || item.length !== 2 || !isFiniteNumber(item[0]) || !isFiniteNumber(item[1])) {
      return null;
    }
    fills.push([item[0], item[1]]);
  }
  return { changes: [...value.changes], fills };
}

function parseMySections(value: unknown): MySections | null {
  if (!isObject(value)) return null;
  if (typeof value.base !== 'string') return null;
  const list = parseFoundList(value.list);
  if (!list) return null;
  if (typeof value.checked !== 'boolean') return null;
  if (!isFiniteNumber(value.changedAt)) return null;
  return { base: value.base, list, checked: value.checked, changedAt: value.changedAt };
}

function parseSectionsAnswer(value: unknown): SectionsAnswer | null {
  if (!isObject(value)) return null;
  if (typeof value.state !== 'string' || !SECTION_STATES.has(value.state as SectionsAnswer['state'])) {
    return null;
  }
  if (value.run !== null && typeof value.run !== 'string') return null;
  const list = parseFoundList(value.list);
  if (!list) return null;
  const drums = parseDrumMarks(value.drums);
  if (!drums) return null;
  const mine = value.mine === null ? null : parseMySections(value.mine);
  if (value.mine !== null && !mine) return null;

  return {
    state: value.state as SectionsAnswer['state'],
    run: value.run,
    list,
    drums,
    mine,
  };
}

function parseSheetNews(value: unknown): SheetNews | null {
  if (!isObject(value)) return null;
  const { state, run, marksAt, writes } = value;
  if (state !== 'waiting' && state !== 'ready' && state !== 'none') return null;
  if (run !== null && typeof run !== 'string') return null;
  if (!isFiniteNumber(marksAt) || marksAt < 0) return null;
  if (writes !== undefined && !isFiniteNumber(writes)) return null;
  return { state, run, marksAt, ...(writes !== undefined && { writes }) };
}

function isHit(value: unknown): value is Hit {
  return Array.isArray(value) && value.length === 4 &&
    isFiniteNumber(value[0]) && typeof value[1] === 'string' &&
    isFiniteNumber(value[2]) && isFiniteNumber(value[3]);
}

// Preserve future stroke names so a choice on this phone can send them back.
function isSigns(value: unknown): value is Sign[] {
  return Array.isArray(value) && value.length <= 4 && new Set(value).size === value.length &&
    value.every(sign => typeof sign === 'string' && /^[a-z]{1,20}$/.test(sign));
}

function isNoteSigns(value: unknown, count: number): value is [number, Sign[]][] {
  let previous = -1;
  if (!Array.isArray(value)) return false;
  for (const pair of value) {
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isInteger(pair[0]) ||
        pair[0] <= previous || pair[0] >= count || !isSigns(pair[1])) return false;
    previous = pair[0];
  }
  return true;
}

// null is malformed, undefined is a statement from a newer app.
function parseMark(value: unknown): SheetMark | null | undefined {
  if (!isObject(value)) return null;
  const { id, base, at, bar, say, of, notes, t, kind, also, signs, to, way } = value;
  if (typeof say !== 'string') return null;
  if (!['draft', 'undo', 'right', 'is', 'not', 'swell'].includes(say)) return undefined;
  if (typeof id !== 'string' || typeof base !== 'string' || !isFiniteNumber(at)) return null;
  if (!Array.isArray(bar) || bar.length !== 2 || !bar.every(isFiniteNumber)) return null;
  const common = { id, base, at, bar: bar as [number, number] };
  switch (say) {
    case 'draft':
      return { ...common, say };
    case 'undo':
      return typeof of === 'string' ? { ...common, say, of } : null;
    case 'right':
      if (!Array.isArray(notes) || !notes.every((note) =>
        Array.isArray(note) && note.length === 2 && isFiniteNumber(note[0]) && typeof note[1] === 'string'
      )) return null;
      if (signs !== undefined && !isNoteSigns(signs, notes.length)) return null;
      return { ...common, say, notes, ...(signs && { signs }) };
    case 'is':
      if (!isFiniteNumber(t) || typeof kind !== 'string') return null;
      if (also !== undefined && (!Array.isArray(also) || !also.length || also.length > 3 ||
          new Set([kind, ...also]).size !== also.length + 1 ||
          !also.every(other => typeof other === 'string' && familyOf(other) === familyOf(kind)))) return null;
      if (signs !== undefined && !isSigns(signs)) return null;
      return { ...common, say, t, kind, ...(also && { also }), ...(signs && { signs }) };
    case 'not':
      return isFiniteNumber(t) && typeof kind === 'string' ? { ...common, say, t, kind } : null;
    case 'swell':
      if (!isFiniteNumber(t) || !isFiniteNumber(to) || t >= to ||
          (way !== 'louder' && way !== 'softer' && way !== 'none')) return null;
      return { ...common, say, t, to, way };
    default:
      return null;
  }
}

function parseSheet(data: Record<string, unknown>): SheetAnswer {
  const news = parseSheetNews(data);
  const { hits, doubt } = data;
  if (!news || !Array.isArray(hits) || hits.length > 20_000 || !hits.every(isHit)) throw away();
  if (doubt !== null && doubt !== 'soft' && doubt !== 'few') throw away();
  const { swells = [] } = data;
  if (!Array.isArray(data.marks) || !Array.isArray(swells)) throw away();
  const marks: SheetMark[] = [];
  for (const raw of [...data.marks, ...swells]) {
    const mark = parseMark(raw);
    if (mark === null) throw away();
    if (mark) marks.push(mark);
  }
  return { ...news, hits, doubt, marks };
}

async function readJsonObject(response: Response): Promise<Record<string, unknown> | null> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) return null;
  const text = await response.text();
  try {
    const parsed: unknown = JSON.parse(text);
    return isObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

async function throwForError(response: Response): Promise<never> {
  if (response.status !== 507 && (response.status < 400 || response.status >= 500)) {
    throw away();
  }
  const data = await readJsonObject(response);
  if (!data) throw away();
  const detail = typeof data.detail === 'string' ? data.detail : response.statusText || AWAY;
  if (response.status === 401) throw new StemError('signed-out', detail);
  if (response.status === 404) throw new StemError('gone', detail);
  throw new StemError('refused', detail);
}

function encode(part: string): string {
  return encodeURIComponent(part);
}

export function createStemApi(
  ask: typeof fetch = (input, init) => fetch(input, init),
  limitMs = DEFAULT_LIMIT_MS,
): StemApi {
  async function request<T>(
    method: string,
    path: string,
    body: unknown,
    handleOk: (response: Response) => Promise<T>,
  ): Promise<T> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(away());
      }, limitMs);
    });

    const headers = body === undefined ? undefined : { 'Content-Type': 'application/json' };
    const init: RequestInit = {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    };

    const run = async (): Promise<T> => {
      const response = await ask(`${BASE}${path}`, init);
      if (!response.ok) return throwForError(response);
      return handleOk(response);
    };

    try {
      return await Promise.race([run(), timeout]);
    } catch (err) {
      if (err instanceof StemError) throw err;
      throw away();
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }

  async function requestJson(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<Record<string, unknown>> {
    return request(method, path, body, async (response) => {
      if (response.status === 204) throw away();
      const data = await readJsonObject(response);
      if (!data) throw away();
      return data;
    });
  }

  async function requestEmpty(method: string, path: string): Promise<void> {
    await request(method, path, undefined, async (response) => {
      if (response.status !== 204) throw away();
    });
  }

  function parseName(data: Record<string, unknown>): { name: string } {
    if (typeof data.name !== 'string') throw away();
    return { name: data.name };
  }

  function parseSong(data: Record<string, unknown>): StemSong {
    if (typeof data.id !== 'string' || typeof data.status !== 'string') throw away();
    const { sections, sheet, ...rest } = data;
    const song = rest as unknown as StemSong;
    const found = parseSectionsAnswer(sections);
    const news = parseSheetNews(sheet);
    if (found) song.sections = found;
    if (news) song.sheet = news;
    return song;
  }

  function parseSaveSections(data: Record<string, unknown>): { mine: MySections; kept: string[] } {
    const mine = parseMySections(data.mine);
    if (!mine || !Array.isArray(data.kept) || !data.kept.every((x): x is string => typeof x === 'string')) {
      throw away();
    }
    return { mine, kept: [...data.kept] };
  }

  return {
    async activate(code, label) {
      return parseName(await requestJson('POST', '/activate', { code, label }));
    },
    async me() {
      return parseName(await requestJson('GET', '/me'));
    },
    async deactivate() {
      await requestEmpty('POST', '/deactivate');
    },
    async add(youtubeId) {
      return parseSong(
        await requestJson('POST', '/songs', {
          link: `https://www.youtube.com/watch?v=${youtubeId}`,
        }),
      );
    },
    async song(id) {
      return parseSong(await requestJson('GET', `/songs/${encode(id)}`));
    },
    async remove(id) {
      try {
        await requestEmpty('DELETE', `/songs/${encode(id)}`);
      } catch (err) {
        if (err instanceof StemError && err.kind === 'gone') return;
        throw err;
      }
    },
    async used(id) {
      await requestEmpty('POST', `/songs/${encode(id)}/used`);
    },
    async sheet(id) {
      return parseSheet(await requestJson('GET', `/songs/${encode(id)}/sheet`));
    },
    async saveMarks(id, marks) {
      const { kept, marksAt } = await requestJson('PUT', `/songs/${encode(id)}/sheet`, { marks });
      if (!Array.isArray(kept) || !kept.every((id) => typeof id === 'string') ||
          !isFiniteNumber(marksAt) || marksAt < 0) throw away();
      return { kept, marksAt };
    },
    async saveSections(id, body) {
      return parseSaveSections(await requestJson('PUT', `/songs/${encode(id)}/sections`, body));
    },
    pieceUrl(id, part, index) {
      return `${BASE}/songs/${encode(id)}/${encode(part)}/${String(index).padStart(4, '0')}.m4a`;
    },
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

/** Repeats a call that fails with 'away' after 1, 2, 4 and then every 5 s, until `forMs` is over. Other errors pass at once. */
export async function patiently<T>(
  call: () => Promise<T>,
  options: { forMs: number; signal?: AbortSignal },
): Promise<T> {
  const { forMs, signal } = options;
  const deadline = Date.now() + forMs;
  let attempt = 0;

  while (true) {
    if (signal?.aborted) throw signal.reason;
    try {
      return await raceAbort(call(), signal);
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      if (!(err instanceof StemError) || err.kind !== 'away') throw err;
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw err;
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      attempt += 1;
      await wait(Math.min(delay, remaining), signal);
    }
  }
}
