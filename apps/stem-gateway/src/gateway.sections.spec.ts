import gateway, { type Env } from './gateway';

const SITE = 'https://drums.example';
// Made by passes.py on the NAS with the key "test-pass-key", see gateway.spec.ts.
const PASS =
  'v1.Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-xyz.38699841f32d2d94425fa39d0b279c11d5d350483b5df9014186d108b7e06c3a';
const PATH = 'songs/0123456789abcdef/sections';
const BODY = JSON.stringify({ base: 'run', list: [], checked: true });

function setUp() {
  const calls: { url: string; method?: string; body: string; pass: string }[] =
    [];
  const env: Env = {
    STEM_KEY: 'secret-app-key',
    STEM_PASS_KEY: 'test-pass-key',
    NAS: {
      async fetch(url, init = {}) {
        calls.push({
          url,
          method: init.method,
          body: new TextDecoder().decode(init.body as Uint8Array),
          pass: new Headers(init.headers).get('Authorization') ?? '',
        });
        return Response.json({ mine: null, kept: [] });
      },
    },
  };
  const ask = (
    method: string,
    path: string,
    body: string | undefined = BODY,
    headers: Record<string, string> = {},
  ) =>
    gateway.fetch(
      new Request(`${SITE}/api/stem/${path}`, {
        method,
        headers: { Origin: SITE, Cookie: `__Host-stem=${PASS}`, ...headers },
        body: method === 'GET' ? undefined : body,
      }),
      env,
    );
  return { calls, ask };
}

describe('corrected sections', () => {
  it('reach the NAS with their body and the pass', async () => {
    const { calls, ask } = setUp();
    const answer = await ask('PUT', PATH);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ mine: null, kept: [] });
    expect(calls).toEqual([
      {
        url: `http://stem/app/v1/${PATH}`,
        method: 'PUT',
        body: BODY,
        pass: `Bearer ${PASS}`,
      },
    ]);
  });

  it('are refused without a pass, from another site and when too big', async () => {
    const { calls, ask } = setUp();
    expect((await ask('PUT', PATH, BODY, { Cookie: '' })).status).toBe(401);
    expect(
      (await ask('PUT', PATH, BODY, { Origin: 'https://other.example' }))
        .status,
    ).toBe(403);
    expect((await ask('PUT', PATH, 'x'.repeat(16_001))).status).toBe(413);
    expect(calls).toEqual([]);
    expect((await ask('PUT', PATH, 'x'.repeat(16_000))).status).toBe(200);
  });

  it.each([
    ['GET', PATH],
    ['POST', PATH],
    ['DELETE', PATH],
    ['PUT', 'songs/0123456789abcdef'],
    ['PUT', 'songs/0123456789ABCDEF/sections'],
    ['PUT', `${PATH}/1`],
  ])('%s %s is not let through', async (method, path) => {
    const { calls, ask } = setUp();
    expect((await ask(method, path)).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
