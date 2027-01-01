function usable(request: Request, response: Response) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  return response.ok && (new URL(request.url).pathname === '/index.html' ||
    (type !== 'text/html' && type !== 'application/xhtml+xml'));
}

export const assetGuard = {
  // Treat a poisoned entry from an older worker as a miss, even for hashed URLs.
  async cachedResponseWillBeUsed({ request, cachedResponse }: { request: Request; cachedResponse?: Response }) {
    return cachedResponse && usable(request, cachedResponse) ? cachedResponse : undefined;
  },

  // A miss must bypass the browser's HTTP cache too.
  async requestWillFetch({ request }: { request: Request }) {
    return new Request(request, { cache: 'reload' });
  },

  async fetchDidSucceed({ request, response }: { request: Request; response: Response }) {
    if (!usable(request, response)) throw new Error('Invalid precache response for ' + request.url);
    return response;
  },
};

type GuardRequest = { request: Request; event?: Event };

export function startPageGuard(manifest: (string | { url: string })[], base: string) {
  const origin = new URL(base).origin;
  const files = new Set(manifest.map((entry) =>
    new URL(typeof entry === 'string' ? entry : entry.url, base).href));

  async function matchesBuild({ request, event }: GuardRequest, response: Response) {
    if (event?.type !== 'install' || new URL(request.url).pathname !== '/index.html') return true;

    // Workers have no DOMParser. Check Vite's src/href attributes, allowing
    // Pages to inject unrelated scripts and change the surrounding markup.
    const html = await response.clone().text();
    const references = /\s(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
    for (const match of html.matchAll(references)) {
      const url = new URL(match[1] ?? match[2] ?? match[3], base);
      url.hash = '';
      if (url.origin === origin && url.pathname.startsWith('/assets/') && !files.has(url.href)) {
        return false;
      }
    }
    return true;
  }

  return {
    async cachedResponseWillBeUsed(input: GuardRequest & { cachedResponse?: Response }) {
      const { cachedResponse } = input;
      return cachedResponse && await matchesBuild(input, cachedResponse) ? cachedResponse : undefined;
    },
    async fetchDidSucceed(input: GuardRequest & { response: Response }) {
      if (!await matchesBuild(input, input.response)) throw new Error('Start page belongs to another build');
      return input.response;
    },
  };
}
