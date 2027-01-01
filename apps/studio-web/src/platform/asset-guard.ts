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
