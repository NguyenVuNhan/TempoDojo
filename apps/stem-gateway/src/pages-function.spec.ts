// Cloudflare wants the function in this folder, which belongs to no project.
// eslint-disable-next-line @nx/enforce-module-boundaries
import { onRequest } from '../../../functions/api/stem/[[path]]';

const URL_ = 'https://drums.example/api/stem/songs';

it('hands the request on with the real address of the caller', async () => {
  const passed: Request[] = [];
  const reply = new Response('fine', { status: 201 });
  const STEM = {
    fetch: async (request: Request) => (passed.push(request), reply),
  };
  const request = new Request(URL_, {
    method: 'POST',
    headers: {
      'CF-Connecting-IP': '203.0.113.9',
      'X-Stem-Client': '1.1.1.1',
      Cookie: 'a=b',
      Origin: 'https://drums.example',
    },
    body: 'hello',
  });
  expect(await onRequest({ request, env: { STEM } })).toBe(reply);
  const [sent] = passed;
  expect([sent.url, sent.method, await sent.text()]).toEqual([
    URL_,
    'POST',
    'hello',
  ]);
  expect(sent.headers.get('X-Stem-Client')).toBe('203.0.113.9');
  expect([sent.headers.get('Cookie'), sent.headers.get('Origin')]).toEqual([
    'a=b',
    'https://drums.example',
  ]);
});

it("doesn't let the browser make up an address", async () => {
  const STEM = {
    fetch: async (request: Request) =>
      Response.json(request.headers.get('X-Stem-Client')),
  };
  const request = new Request(URL_, {
    headers: { 'X-Stem-Client': '1.1.1.1' },
  });
  expect(await (await onRequest({ request, env: { STEM } })).json()).toBe('');
});

it.each([
  ['there is no link to STEM', {}],
  [
    'the link is broken',
    { STEM: { fetch: () => Promise.reject(new Error('gone')) } },
  ],
])('says that STEM is away when %s', async (_, env) => {
  const answer = await onRequest({ request: new Request(URL_), env });
  expect([answer.status, answer.headers.get('Cache-Control')]).toEqual([
    502,
    'no-store',
  ]);
  expect(await answer.json()).toEqual({
    detail: "STEM can't be reached right now.",
  });
});
