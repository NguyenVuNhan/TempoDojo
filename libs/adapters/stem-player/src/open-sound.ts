import checkSmall from './audio/check/check.m4a?inline';
import { PlayerEngine } from './audio/engine';
import { CANNOT_PLAY, smallOffset, trimSmall, type Unpacker } from './audio/pieces';
import type { StemApi, StemSong } from './contract';
import type { SoundEngine } from './sound-engine';

const DEFAULT_LIMIT_MS = 15_000;

function mediaType(response: Response): string {
  return (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
}

async function dataBytes(url: string): Promise<ArrayBuffer> {
  if (url.startsWith('data:')) {
    const comma = url.indexOf(',');
    const meta = url.slice(5, comma);
    const body = url.slice(comma + 1);
    if (meta.endsWith(';base64')) {
      const binary = atob(body);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
      return out.buffer;
    }
    return new TextEncoder().encode(decodeURIComponent(body)).buffer;
  }
  return (await fetch(url)).arrayBuffer();
}

function cancelBody(response: Response): void {
  void response.body?.cancel().catch(() => undefined);
}

function guardFetch(ask: typeof fetch): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init) => {
    const response = await ask(url, init);
    const type = mediaType(response);
    if (response.ok && type !== 'audio/mp4') {
      cancelBody(response);
      throw new Error(`Unexpected piece type: ${type || 'none'}.`);
    }
    if ((response.status === 401 || response.status === 404) && type !== 'application/json') {
      cancelBody(response);
      throw new Error(`Unexpected ${response.status} type: ${type || 'none'}.`);
    }
    return response;
  };
}

/** For PlayerEngine.create: always the small files, or an Error with CANNOT_PLAY. */
export async function findSmall(context: BaseAudioContext): Promise<Unpacker> {
  const file = await dataBytes(checkSmall);
  const offset = await smallOffset(context, file);
  if (offset === null) throw new Error(CANNOT_PLAY);
  return {
    quality: 'small',
    async unpack(piece, frames) {
      const buffer = await context.decodeAudioData(piece);
      const left = buffer.getChannelData(0);
      const right = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
      return trimSmall(left, right, offset, frames);
    },
  };
}

export function openSound(
  api: Pick<StemApi, 'pieceUrl'>,
  song: StemSong,
  onLost: (why: 'signed-out' | 'gone') => void,
  deps?: { create?: typeof PlayerEngine.create; ask?: typeof fetch; limitMs?: number },
): Promise<SoundEngine> {
  const create = deps?.create ?? PlayerEngine.create;
  const ask = deps?.ask ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  const limitMs = deps?.limitMs ?? DEFAULT_LIMIT_MS;

  const seen = new Set<'signed-out' | 'gone'>();
  let timedOut = false;

  const lost = (why: 'signed-out' | 'gone'): void => {
    if (timedOut || seen.has(why)) return;
    seen.add(why);
    onLost(why);
  };

  return new Promise<SoundEngine>((resolve, reject) => {
    let creating: Promise<PlayerEngine>;
    try {
      creating = create(
        {
          frames: song.frames,
          near: false,
          pieceUrl: (part, index) => api.pieceUrl(song.id, part, index),
          fetch: guardFetch(ask),
          onSignedOut: () => lost('signed-out'),
        },
        undefined,
        findSmall,
      );
    } catch (error) {
      reject(error);
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      reject(new Error('Opening sound timed out.'));
    }, limitMs);

    creating.then(
      (engine) => {
        clearTimeout(timer);
        if (timedOut) {
          engine.dispose();
          return;
        }
        engine.addEventListener('error', () => lost('gone'));
        resolve(engine);
      },
      (error: unknown) => {
        clearTimeout(timer);
        if (!timedOut) reject(error);
      },
    );
  });
}
