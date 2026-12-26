import gateway, { type Env } from './gateway';

const SITE = 'https://drums.example';
// Made by passes.py on the NAS with the key "test-pass-key", so both sides are known to agree.
const PASS =
  'v1.Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-Ab_-xyz.38699841f32d2d94425fa39d0b279c11d5d350483b5df9014186d108b7e06c3a';
const SONG = '0123456789abcdef';
const AWAY = { detail: "STEM can't be reached right now." };
const INACTIVE = { detail: 'This device is no longer active.' };
const CLEARED =
  '__Host-stem=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0';

const ROUTES: [string, string][] = [
  ['POST', 'activate'],
  ['GET', 'me'],
  ['POST', 'deactivate'],
  ['POST', 'songs'],
  ['GET', `songs/${SONG}`],
  ['DELETE', `songs/${SONG}`],
  ['POST', `songs/${SONG}/used`],
  ['GET', `songs/${SONG}/drums/0000.m4a`],
];

type Answer = (url: string, init: RequestInit) => Response | Promise<Response>;

function nas(answer: Answer = () => Response.json({ ok: true })) {
  const calls: {
    url: string;
    init: RequestInit;
    headers: Record<string, string>;
  }[] = [];
  const env: Env = {
    STEM_KEY: 'secret-app-key',
    STEM_PASS_KEY: 'test-pass-key',
    NAS: {
      async fetch(url, init = {}) {
        calls.push({
          url,
          init,
          headers: Object.fromEntries(new Headers(init.headers)),
        });
        return answer(url, init);
      },
    },
  };
  return { env, calls };
}

function ask(
  env: Env,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: BodyInit,
) {
  const all: Record<string, string> = {
    Origin: SITE,
    Cookie: `other=1; __Host-stem=${PASS}`,
    'X-Stem-Client': '203.0.113.9',
    ...headers,
  };
  const kept = Object.fromEntries(
    Object.entries(all).filter(([, value]) => value !== ''),
  );
  const request = new Request(`${SITE}/api/stem/${path}`, {
    method,
    headers: kept,
    body: body ?? (method === 'POST' ? '{}' : undefined),
    ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
  } as RequestInit);
  return gateway.fetch(request, env);
}

const told = async (answer: Response) => [answer.status, await answer.json()];

/** Checking a pass takes real time, also while the clock stands still. */
async function until(done: () => unknown) {
  while (!done()) await new Promise((resolve) => setImmediate(resolve));
}

let logged: string[];
beforeEach(() => {
  logged = [];
  for (const kind of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, kind).mockImplementation(
      (...words) => void logged.push(words.join(' ')),
    );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('which requests get through', () => {
  it.each(ROUTES)(
    '%s %s reaches the same place on the NAS',
    async (method, path) => {
      const { env, calls } = nas(() =>
        path === 'activate'
          ? Response.json({ name: 'Max', pass: PASS })
          : Response.json({ ok: true }),
      );
      await ask(env, method, path);
      expect(calls.map((call) => [call.init.method, call.url])).toEqual([
        [method, `http://stem/app/v1/${path}`],
      ]);
    },
  );

  it.each([
    ['GET', 'activate'],
    ['PUT', 'songs'],
    ['HEAD', 'me'],
    ['OPTIONS', 'me'],
    ['GET', ''],
    ['GET', 'songs'],
    ['GET', 'me/'],
    ['GET', '../../internal/ready'],
    ['GET', 'songs/../../../internal/ready'],
    ['GET', 'songs/%2e%2e/%2e%2e/me'],
    ['GET', `songs/${SONG}%2f..`],
    ['GET', `songs/${SONG.toUpperCase()}`],
    ['GET', `songs/${SONG}/drums/00000.m4a`],
    ['GET', `songs/${SONG}/drums/0000.flac`],
    ['GET', `songs/${SONG}/..%2fdrums/0000.m4a`],
    ['GET', 'me%0a'],
  ])('%s %s is unknown', async (method, path) => {
    const { env, calls } = nas();
    const answer = await ask(env, method, path);
    expect(answer.status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('leaves out what follows the question mark', async () => {
    const { env, calls } = nas();
    await ask(env, 'GET', 'me?next=/internal');
    expect(calls[0].url).toBe('http://stem/app/v1/me');
  });
});

describe('other sites', () => {
  const changing = ROUTES.filter(([method]) => method !== 'GET');
  it.each(changing)("can't %s %s", async (method, path) => {
    const { env, calls } = nas();
    for (const Origin of [
      '',
      'null',
      'https://evil.example',
      'http://drums.example',
      `${SITE}.evil.example`,
    ])
      expect((await ask(env, method, path, { Origin })).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it("can't read either", async () => {
    const { env, calls } = nas();
    expect(
      (
        await ask(env, 'GET', 'me', {
          'Sec-Fetch-Site': 'cross-site',
          Origin: '',
        })
      ).status,
    ).toBe(403);
    expect(calls).toEqual([]);
    expect(
      (
        await ask(env, 'GET', 'me', {
          'Sec-Fetch-Site': 'same-origin',
          Origin: '',
        })
      ).status,
    ).toBe(200);
  });
});

describe('large requests', () => {
  it('are refused, also when they come in parts', async () => {
    const { env, calls } = nas();
    expect(
      (await ask(env, 'POST', 'songs', {}, 'x'.repeat(16_001))).status,
    ).toBe(413);
    const parts = new ReadableStream({
      start(control) {
        for (let n = 0; n < 3; n++) control.enqueue(new Uint8Array(6_000));
        control.close();
      },
    });
    expect((await ask(env, 'POST', 'songs', {}, parts)).status).toBe(413);
    expect(calls).toEqual([]);
    expect(
      (await ask(env, 'POST', 'songs', {}, 'x'.repeat(16_000))).status,
    ).toBe(200);
  });
});

describe('passes', () => {
  it.each([
    ['none', ''],
    ['another cookie', `x__Host-stem=${PASS}`],
    ['an empty one', '__Host-stem='],
    ['no signature', `__Host-stem=${PASS.split('.').slice(0, 2).join('.')}`],
    ['nonsense', '__Host-stem=%00é'.normalize()],
  ])('%s: turned away without asking the NAS', async (_, Cookie) => {
    const { env, calls } = nas();
    for (const [method, path] of ROUTES) {
      if (path === 'activate' || path === 'deactivate') continue;
      const answer = await ask(env, method, path, { Cookie });
      expect(await told(answer)).toEqual([401, INACTIVE]);
      expect(answer.headers.get('Set-Cookie')).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it.each([
    ['signature', PASS.slice(0, -1) + 'b'],
    ['pass', PASS.replace('xyz', 'xyy')],
  ])(
    'with a changed %s never reach the NAS, but might only mean that our key is wrong',
    async (_, pass) => {
      const { env, calls } = nas();
      const answer = await ask(env, 'GET', 'me', {
        Cookie: `__Host-stem=${pass}`,
      });
      expect(answer.headers.get('Set-Cookie')).toBeNull();
      expect(await told(answer)).toEqual([502, AWAY]);
      expect(calls).toEqual([]);
      expect(logged.join()).toContain('STEM_PASS_KEY');
    },
  );

  it('go along as a header, with nothing else from the browser', async () => {
    const { env, calls } = nas();
    await ask(
      env,
      'POST',
      'songs',
      {
        'X-Stem-Key': 'guess',
        Authorization: 'Bearer guess',
        'X-Real-IP': '1.1.1.1',
      },
      '{"link":"é"}',
    );
    expect(calls[0].headers).toEqual({
      authorization: `Bearer ${PASS}`,
      'content-type': 'application/json',
      'x-stem-client': '203.0.113.9',
      'x-stem-key': 'secret-app-key',
    });
    expect(
      new TextDecoder().decode(calls[0].init.body as Uint8Array<ArrayBuffer>),
    ).toBe('{"link":"é"}');
    expect(calls[0].init.redirect).toBe('manual');
  });
});

describe('answers', () => {
  it('bring only what the page needs, piece by piece', async () => {
    let more: (() => void) | undefined;
    const slow = new ReadableStream({
      async start(control) {
        control.enqueue(new Uint8Array([1, 2]));
        await new Promise<void>((resolve) => (more = resolve));
        control.enqueue(new Uint8Array([3]));
        control.close();
      },
    });
    const headers = {
      'Content-Type': 'audio/mp4',
      'Content-Length': '3',
      Server: 'x',
      'Set-Cookie': 'a=b',
      'Cache-Control': 'public',
    };
    const answer = await ask(
      nas(() => new Response(slow, { headers })).env,
      'GET',
      ROUTES[7][1],
    );
    expect(Object.fromEntries(answer.headers)).toEqual({
      'cache-control': 'no-store',
      'content-length': '3',
      'content-type': 'audio/mp4',
      'x-content-type-options': 'nosniff',
    });
    const reader = answer.body?.getReader();
    expect((await reader?.read())?.value).toEqual(new Uint8Array([1, 2]));
    more?.();
    expect((await reader?.read())?.value).toEqual(new Uint8Array([3]));
  });

  it('that break off end in an error', async () => {
    const broken = new ReadableStream({
      start(control) {
        control.enqueue(new Uint8Array(5));
        setTimeout(() => control.error(new Error('gone')));
      },
    });
    const answer = await ask(
      nas(
        () =>
          new Response(broken, { headers: { 'Content-Type': 'audio/mp4' } }),
      ).env,
      'GET',
      ROUTES[7][1],
    );
    await expect(answer.arrayBuffer()).rejects.toThrow();
  });

  it('keep what the NAS says, and how long to wait', async () => {
    const { env } = nas(() =>
      Response.json(
        { detail: 'Slow down.' },
        { status: 429, headers: { 'Retry-After': '30' } },
      ),
    );
    const answer = await ask(env, 'POST', 'songs');
    expect(answer.headers.get('Retry-After')).toBe('30');
    expect(await told(answer)).toEqual([429, { detail: 'Slow down.' }]);
  });

  it('may be empty', async () => {
    const answer = await ask(
      nas(() => new Response(null, { status: 204 })).env,
      'POST',
      `songs/${SONG}/used`,
    );
    expect([answer.status, await answer.text()]).toEqual([204, '']);
  });
});

describe('activating', () => {
  it('puts the pass where the page never sees it', async () => {
    const { env, calls } = nas(() =>
      Response.json({ name: 'Max', pass: PASS }),
    );
    const answer = await ask(
      env,
      'POST',
      'activate',
      { Cookie: '' },
      '{"code":"A","label":"Phone"}',
    );
    expect(answer.headers.get('Set-Cookie')).toBe(
      `__Host-stem=${PASS}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=34560000`,
    );
    expect(await told(answer)).toEqual([200, { name: 'Max' }]);
    expect(calls[0].headers).not.toHaveProperty('authorization');
  });

  it('passes on a refusal without a cookie', async () => {
    const answer = await ask(
      nas(() => Response.json({ detail: 'No.' }, { status: 403 })).env,
      'POST',
      'activate',
    );
    expect(answer.headers.get('Set-Cookie')).toBeNull();
    expect(await told(answer)).toEqual([403, { detail: 'No.' }]);
  });

  it.each([
    ['no pass', { name: 'Max' }],
    [
      'a pass that could add to the cookie',
      { name: 'Max', pass: `${PASS}; Domain=evil` },
    ],
    [
      'a pass made with another key',
      { name: 'Max', pass: PASS.replace('xyz', 'xyy') },
    ],
  ])('fails with %s', async (_, body) => {
    const answer = await ask(
      nas(() => Response.json(body)).env,
      'POST',
      'activate',
    );
    expect(answer.headers.get('Set-Cookie')).toBeNull();
    expect(await told(answer)).toEqual([502, AWAY]);
  });
});

it("gives back the device's place when its pass can't be used", async () => {
  const made = PASS.replace('xyz', 'xyy');
  const { env, calls } = nas((url) =>
    url.endsWith('activate')
      ? Response.json({ name: 'Max', pass: made })
      : new Response(null, { status: 204 }),
  );
  expect((await ask(env, 'POST', 'activate')).status).toBe(502);
  expect(calls.map((call) => call.url)).toEqual([
    'http://stem/app/v1/activate',
    'http://stem/app/v1/deactivate',
  ]);
  expect(calls[1].headers['authorization']).toBe(`Bearer ${made}`);
});

describe('leaving', () => {
  it.each<[string, Answer]>([
    ['works', () => new Response(null, { status: 204 })],
    [
      'works when the device was removed already',
      () => Response.json(INACTIVE, { status: 401 }),
    ],
    ['works when the NAS is off', () => Promise.reject(new Error('off'))],
  ])('%s', async (_, reply) => {
    const { env, calls } = nas(reply);
    const answer = await ask(env, 'POST', 'deactivate');
    expect([answer.status, answer.headers.get('Set-Cookie')]).toEqual([
      204,
      CLEARED,
    ]);
    expect(calls).toHaveLength(1);
  });

  it('works without a good pass', async () => {
    const { env, calls } = nas();
    const answer = await ask(env, 'POST', 'deactivate', {
      Cookie: '__Host-stem=old',
    });
    expect([answer.status, answer.headers.get('Set-Cookie')]).toEqual([
      204,
      CLEARED,
    ]);
    expect(calls).toEqual([]);
  });
});

describe('when the NAS no longer accepts something', () => {
  it('signs out a device that was removed', async () => {
    const answer = await ask(
      nas(() => Response.json(INACTIVE, { status: 401 })).env,
      'GET',
      'me',
    );
    expect(answer.headers.get('Set-Cookie')).toBe(CLEARED);
    expect(await told(answer)).toEqual([401, INACTIVE]);
  });

  it("doesn't sign anyone out because its own key is out of date", async () => {
    const answer = await ask(
      nas(() => Response.json({ detail: 'Wrong key.' }, { status: 401 })).env,
      'GET',
      'me',
    );
    expect(answer.headers.get('Set-Cookie')).toBeNull();
    expect(await told(answer)).toEqual([502, AWAY]);
  });
});

describe("when STEM can't be reached", () => {
  it.each<[string, Answer]>([
    [
      'the tunnel is off',
      () =>
        Promise.reject(
          new Error('ProxyError: destination_not_found secret-app-key'),
        ),
    ],
    [
      'the proxy has nobody to ask',
      () =>
        new Response('<html>', {
          status: 502,
          headers: { 'Content-Type': 'text/html' },
        }),
    ],
    [
      'the proxy refuses',
      () =>
        new Response('<html>', {
          status: 403,
          headers: { 'Content-Type': 'text/html' },
        }),
    ],
    [
      'the answer leads elsewhere',
      () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.example' },
        }),
    ],
    [
      'the answer is a page',
      () =>
        new Response('<html>', { headers: { 'Content-Type': 'text/html' } }),
    ],
    [
      'the answer is broken',
      () =>
        new Response('{', {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
    ],
  ])('says so if %s', async (_, reply) => {
    const answer = await ask(nas(reply).env, 'GET', 'me');
    expect([
      answer.headers.get('Set-Cookie'),
      answer.headers.get('Cache-Control'),
    ]).toEqual([null, 'no-store']);
    expect(await told(answer)).toEqual([502, AWAY]);
  });

  it.each(['STEM_KEY', 'STEM_PASS_KEY'] as const)(
    'says so without %s',
    async (name) => {
      const { env, calls } = nas();
      expect(
        await told(
          await ask(
            { ...env, [name]: undefined as unknown as string },
            'GET',
            'me',
          ),
        ),
      ).toEqual([502, AWAY]);
      expect(calls).toEqual([]);
    },
  );

  it('gives up after 20 seconds, but only on the start of an answer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let signal: AbortSignal | null | undefined;
    const silent = ask(
      nas((_, init) => ((signal = init.signal), new Promise(() => undefined)))
        .env,
      'GET',
      'me',
    );
    await until(() => signal);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await told(await silent)).toEqual([502, AWAY]);
    expect(signal?.aborted).toBe(true);

    const body = new ReadableStream();
    const slow = await ask(
      nas(
        (_, init) => (
          (signal = init.signal),
          new Response(body, { headers: { 'Content-Type': 'audio/mp4' } })
        ),
      ).env,
      'GET',
      ROUTES[7][1],
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect([slow.status, signal?.aborted]).toEqual([200, false]);
  });

  it('gives up on half an activation too', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const half = new ReadableStream();
    const { env, calls } = nas(
      () =>
        new Response(half, { headers: { 'Content-Type': 'application/json' } }),
    );
    const waiting = ask(env, 'POST', 'activate');
    await until(() => calls.length);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await told(await waiting)).toEqual([502, AWAY]);
  });
});

it('never shows a secret, whatever happens', async () => {
  const replies: Answer[] = [
    () => Response.json({ name: 'Max', pass: PASS }),
    () => Response.json({ name: 'Max', pass: PASS.replace('xyz', 'xyy') }),
    () => Response.json({ detail: 'Wrong key.' }, { status: 401 }),
    () => Promise.reject(new Error(`secret-app-key test-pass-key ${PASS}`)),
  ];
  for (const reply of replies)
    for (const [method, path] of ROUTES) {
      if (path !== 'activate' && reply === replies[0]) continue; // only activating ever answers with a pass
      if (path !== 'activate' && reply === replies[1]) continue;
      const answer = await ask(nas(reply).env, method, path);
      const headers = [...answer.headers].filter(
        ([name]) => name !== 'set-cookie',
      );
      const seen =
        JSON.stringify(headers) + (await answer.text()) + logged.join('\n');
      for (const secret of ['secret-app-key', 'test-pass-key', 'v1.Ab_-'])
        expect(seen).not.toContain(secret);
    }
  expect(logged.length).toBeGreaterThan(0);
});
