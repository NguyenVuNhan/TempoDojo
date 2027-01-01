import { startPageGuard } from './asset-guard';

const request = new Request('https://example.org/index.html?__WB_REVISION__=1');
const event = new Event('install');
const page = (markup: string) => new Response(markup, { headers: { 'Content-Type': 'text/html' } });

describe('start page during install', () => {
  it.each([
    '<script src="/assets/old.js"></script>',
    "<link rel='stylesheet' href='assets/old.css'>",
    '<link rel=modulepreload href=/assets/old.js>',
    '<script src="https://example.org/assets/old.js"></script>',
  ])('refuses an old reference on network and cache hits: %s', async (markup) => {
    const guard = startPageGuard([{ url: 'assets/current.js' }], request.url);
    const response = page('<script src="/assets/current.js"></script>' + markup);
    expect(await guard.cachedResponseWillBeUsed({ request, event, cachedResponse: response })).toBeUndefined();
    await expect(guard.fetchDidSucceed({ request, event, response })).rejects.toThrow();
  });

  it('accepts Workbox relative URLs and ignores edge scripts outside the app', async () => {
    const guard = startPageGuard([{ url: 'assets/current.js' }, '/assets/style.css'], request.url);
    const response = page(`
      <script src="/assets/current.js"></script><link href="/assets/style.css">
      <script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>
      <script src="/cdn-cgi/scripts/rocket-loader.min.js"></script>
      <script src="https://example.net/assets/other.js"></script>`);
    expect(await guard.fetchDidSucceed({ request, event, response })).toBe(response);
    expect(await guard.cachedResponseWillBeUsed({ request, event, cachedResponse: response })).toBe(response);
    expect(await response.text()).toContain('current.js');
  });
});
