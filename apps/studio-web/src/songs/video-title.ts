const TIMEOUT_MS = 6_000;
const MAX_TITLE_LENGTH = 200;

/** The video's own title, or null: unknown, private, offline or slower than 6 s. Never rejects. */
export async function videoTitle(
  youtubeId: string,
  ask: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) return null;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  const address = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(
    `https://www.youtube.com/watch?v=${youtubeId}`,
  )}`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<null>((resolve) => {
    const finish = () => resolve(null);
    controller.signal.addEventListener('abort', finish, { once: true });
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, TIMEOUT_MS);
  });

  const load = async (): Promise<string | null> => {
    try {
      const response = await ask(address, {
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const data: unknown = await response.json();
      if (typeof data !== 'object' || data === null || Array.isArray(data)) return null;
      const raw = (data as Record<string, unknown>).title;
      if (typeof raw !== 'string') return null;
      const trimmed = raw.trim().slice(0, MAX_TITLE_LENGTH);
      return trimmed || null;
    } catch {
      return null;
    }
  };

  try {
    return await Promise.race([load(), stopped]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
