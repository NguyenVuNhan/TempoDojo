import gateway, { type Env } from './gateway';

const SITE = 'https://drums.example';
// Made by passes.py on the NAS with the key "test-pass-key", see gateway.spec.ts.
const PASS =
  'v1.Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-xyz.38699841f32d2d94425fa39d0b279c11d5d350483b5df9014186d108b7e06c3a';
const PATH = 'songs/0123456789abcdef/sheet';
const BODY = JSON.stringify({ marks: [] });

function setUp(reply: () => Response = () => Response.json({ kept: [] })) {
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
        return reply();
      },
    },
  };
  const ask = (
    method: string,
    path: string,
    body: string | undefined = method === 'GET' ? undefined : BODY,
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

describe('drum sheet', () => {
  it('reads the draft from the NAS with the pass', async () => {
    const draft = {
      state: 'ready',
      run: 'r1',
      hits: [[1.234, 'snare', 0.71, 0.93]],
      doubt: null,
      marks: [],
      marksAt: 0,
    };
    const { calls, ask } = setUp(() => Response.json(draft));
    const answer = await ask('GET', PATH);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(draft);
    expect(calls).toEqual([
      {
        url: `http://stem/app/v1/${PATH}`,
        method: 'GET',
        body: '',
        pass: `Bearer ${PASS}`,
      },
    ]);
  });

  it('sends marks to the NAS with their body and the pass', async () => {
    const reply = { kept: ['m1'], marksAt: 1234 };
    const { calls, ask } = setUp(() => Response.json(reply));
    const answer = await ask('PUT', PATH, BODY);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(reply);
    expect(calls).toEqual([
      {
        url: `http://stem/app/v1/${PATH}`,
        method: 'PUT',
        body: BODY,
        pass: `Bearer ${PASS}`,
      },
    ]);
  });

  it('passes a large draft answer whole', async () => {
    const hits = Array.from({ length: 9_000 }, (_, i) => [
      Number((i * 0.05).toFixed(3)),
      'snare',
      0.75,
      0.9,
    ]);
    const draft = {
      state: 'ready',
      run: 'r1',
      hits,
      doubt: null,
      marks: [],
      marksAt: 0,
    };
    expect(JSON.stringify(draft).length).toBeGreaterThan(200_000);
    const { ask } = setUp(() => Response.json(draft));
    const answer = await ask('GET', PATH);
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(draft);
  });

  it('is refused without a pass, from another site and when too big', async () => {
    const { calls, ask } = setUp();
    expect((await ask('GET', PATH, undefined, { Cookie: '' })).status).toBe(
      401,
    );
    expect((await ask('PUT', PATH, BODY, { Cookie: '' })).status).toBe(401);
    expect(
      (
        await ask('GET', PATH, undefined, {
          'Sec-Fetch-Site': 'cross-site',
          Origin: '',
        })
      ).status,
    ).toBe(403);
    expect(
      (await ask('PUT', PATH, BODY, { Origin: 'https://other.example' }))
        .status,
    ).toBe(403);
    expect((await ask('PUT', PATH, 'x'.repeat(16_001))).status).toBe(413);
    expect(calls).toEqual([]);
    expect((await ask('PUT', PATH, 'x'.repeat(16_000))).status).toBe(200);
  });

  it.each([
    ['POST', PATH],
    ['DELETE', PATH],
    ['PATCH', PATH],
    ['GET', 'songs/0123456789ABCDEF/sheet'],
    ['PUT', 'songs/0123456789ABCDEF/sheet'],
    ['GET', `${PATH}/1`],
    ['PUT', `${PATH}/1`],
  ])('%s %s is not let through', async (method, path) => {
    const { calls, ask } = setUp();
    expect((await ask(method, path)).status).toBe(404);
    expect(calls).toEqual([]);
  });
});
