import { assetGuard } from './asset-guard';

const html = new Response('<html>', { headers: { 'Content-Type': 'Text/HTML; charset=utf-8' } });

describe('precache during a deployment', () => {
  it.each(['js', 'mjs', 'css', 'wasm', 'woff2', 'sf2', 'svg'])(
    'rejects HTML for a .%s file even on an unchanged cache key',
    async (ext) => {
      const request = new Request('https://example.org/assets/file.' + ext + '?v=1');
      expect(await assetGuard.cachedResponseWillBeUsed({ request, cachedResponse: html })).toBeUndefined();
      await expect(assetGuard.fetchDidSucceed({ request, response: html })).rejects.toThrow();
      expect((await assetGuard.requestWillFetch({ request })).cache).toBe('reload');
    },
  );

  it('keeps the start page and valid assets available offline', async () => {
    for (const [path, response] of [
      ['/index.html?__WB_REVISION__=123', html],
      ['/soundfont/sonivox.sf2', new Response(new Uint8Array(2))],
    ] as const) {
      const request = new Request('https://example.org' + path);
      expect(await assetGuard.cachedResponseWillBeUsed({ request, cachedResponse: response })).toBe(response);
      expect(await assetGuard.fetchDidSucceed({ request, response })).toBe(response);
    }
  });
});
