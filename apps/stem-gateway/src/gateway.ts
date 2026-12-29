/**
 * Stands between TempoDojo's pages and the STEM service on the NAS. It lets through only what is listed here, and only
 * from devices with a pass. The pass stays in a cookie that no script can read. Which passes still count, only the NAS knows.
 */
export interface Env {
  NAS: { fetch(input: string, init?: RequestInit): Promise<Response> };
  STEM_KEY: string;
  STEM_PASS_KEY: string;
}

const ROUTES: [string, RegExp][] = [
  ['POST', /^activate$/],
  ['GET', /^me$/],
  ['POST', /^deactivate$/],
  ['POST', /^songs$/],
  ['GET', /^songs\/[0-9a-f]{16}$/],
  ['DELETE', /^songs\/[0-9a-f]{16}$/],
  ['POST', /^songs\/[0-9a-f]{16}\/used$/],
  ['PUT', /^songs\/[0-9a-f]{16}\/sections$/],
  ['GET', /^songs\/[0-9a-f]{16}\/sheet$/],
  ['PUT', /^songs\/[0-9a-f]{16}\/sheet$/],
  ['GET', /^songs\/[0-9a-f]{16}\/[a-z]+\/[0-9]{4}\.m4a$/],
];
const HERE = '/api/stem/';
const LARGEST_REQUEST = 16_000;
const PATIENCE = 20_000;
const COOKIE = '__Host-stem';
const COOKIE_RULES = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const CLEARED = `${COOKIE}=; ${COOKIE_RULES}; Max-Age=0`;
const DAYS_400 = 34_560_000; // the longest that browsers allow
const PASS = /^(v1\.[\w-]{43})\.([0-9a-f]{64})$/;
const INACTIVE = 'This device is no longer active.';
const OTHER_KEY = "a pass that STEM_PASS_KEY doesn't fit";
const AWAY = "STEM can't be reached right now.";

/** The NAS can't be asked, or its answer makes no sense. The message is logged, so it must not hold a secret. */
class Away extends Error {}

function tell(status: number, body: object | null, cookie?: string): Response {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (body) headers.set('Content-Type', 'application/json');
  if (cookie) headers.set('Set-Cookie', cookie);
  return new Response(body && JSON.stringify(body), { status, headers });
}

const refuse = (status: number, detail: string, cookie?: string) =>
  tell(status, { detail }, cookie);

function fromOurPages(request: Request, origin: string): boolean {
  if (request.method === 'GET')
    return request.headers.get('Sec-Fetch-Site') !== 'cross-site';
  return request.headers.get('Origin') === origin;
}

/** The body, or null if it is too big. */
async function read(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body?.getReader();
  for (
    let part = await reader?.read();
    part?.value;
    part = await reader?.read()
  ) {
    size += part.value.length;
    if (size > LARGEST_REQUEST) return null;
    parts.push(part.value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    body.set(part, at);
    at += part.length;
  }
  return body;
}

/** Whether the NAS made this pass, see passes.py. */
async function isGenuine(pass: string, key: string): Promise<boolean> {
  const [, unsigned, signature] = PASS.exec(pass) ?? [];
  if (!unsigned) return false;
  const text = new TextEncoder();
  const hmac = { name: 'HMAC', hash: 'SHA-256' };
  const secret = await crypto.subtle.importKey(
    'raw',
    text.encode(key),
    hmac,
    false,
    ['verify'],
  );
  const bytes = Uint8Array.from(signature.match(/../g) ?? [], (pair) =>
    parseInt(pair, 16),
  );
  return crypto.subtle.verify('HMAC', secret, bytes, text.encode(unsigned)); // takes the same time for every wrong one
}

async function passOf(request: Request, env: Env): Promise<string | null> {
  const pairs = (request.headers.get('Cookie') ?? '')
    .split(';')
    .map((pair) => pair.trim());
  const pass = pairs
    .find((pair) => pair.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  if (!pass || !PASS.test(pass)) return null;
  // Made up, or our key is wrong. A device must not be told that it was removed because of our key.
  if (!(await isGenuine(pass, env.STEM_PASS_KEY))) throw new Away(OTHER_KEY);
  return pass;
}

/** Asks the NAS. Pieces of songs are passed on as they come in; everything else is short and read right away. */
async function askNas(
  request: Request,
  env: Env,
  path: string,
  body: Uint8Array<ArrayBuffer>,
  pass: string | null,
) {
  const headers = new Headers({
    'X-Stem-Key': env.STEM_KEY,
    'X-Stem-Client': request.headers.get('X-Stem-Client') ?? '', // from TempoDojo's function, not the browser
  });
  if (pass) headers.set('Authorization', `Bearer ${pass}`);
  if (body.length) headers.set('Content-Type', 'application/json');
  const stop = new AbortController();
  const answering = (async () => {
    const answer = await env.NAS.fetch(`http://stem/app/v1/${path}`, {
      method: request.method,
      headers,
      body: body.length ? body : undefined,
      redirect: 'manual',
      signal: stop.signal,
    });
    const type = answer.headers.get('Content-Type');
    if (answer.status === 204 || (answer.ok && type === 'audio/mp4'))
      return { answer, json: null };
    if (type !== 'application/json')
      throw new Away(`an unexpected answer (${answer.status})`);
    const json: Record<string, unknown> = await answer.json();
    if (answer.status === 401 && json.detail !== INACTIVE)
      throw new Away('the NAS refuses STEM_KEY');
    return { answer, json };
  })();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Away('no answer in time'));
      stop.abort();
    }, PATIENCE);
  });
  try {
    return await Promise.race([answering, silence]);
  } finally {
    clearTimeout(timer);
  }
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.startsWith(HERE)
    ? url.pathname.slice(HERE.length)
    : '';
  if (
    !ROUTES.some(
      ([method, known]) => method === request.method && known.test(path),
    )
  )
    return refuse(404, 'Not found.');
  if (!fromOurPages(request, url.origin))
    return refuse(403, 'This request came from another site.');
  const body = await read(request);
  if (!body) return refuse(413, 'This request is too big.');
  if (!env.STEM_KEY || !env.STEM_PASS_KEY) throw new Away('a key is missing');

  if (path === 'deactivate') {
    // This device forgets its pass whatever the NAS says.
    const pass = await passOf(request, env).catch(report);
    if (pass) await askNas(request, env, path, body, pass).catch(report);
    return tell(204, null, CLEARED);
  }
  const pass = path === 'activate' ? null : await passOf(request, env);
  if (!pass && path !== 'activate') return refuse(401, INACTIVE);

  const { answer, json } = await askNas(request, env, path, body, pass);
  if (path === 'activate' && answer.ok) {
    const made = String(json?.pass);
    if (!PASS.test(made)) throw new Away('activating gave no pass');
    if (!(await isGenuine(made, env.STEM_PASS_KEY))) {
      // Nobody will ever use it, so it must not take one of the person's places.
      await askNas(request, env, 'deactivate', new Uint8Array(), made).catch(
        report,
      );
      throw new Away(OTHER_KEY);
    }
    return tell(
      200,
      { name: json?.name },
      `${COOKIE}=${made}; ${COOKIE_RULES}; Max-Age=${DAYS_400}`,
    );
  }
  const told = json
    ? tell(answer.status, json, answer.status === 401 ? CLEARED : undefined)
    : new Response(answer.body, {
        status: answer.status,
        headers: tell(200, null).headers,
      });
  for (const name of json
    ? ['Retry-After']
    : ['Content-Type', 'Content-Length']) {
    const value = answer.headers.get(name);
    if (value) told.headers.set(name, value);
  }
  return told;
}

function report(error: unknown): void {
  // Other errors may quote what was sent.
  console.error(
    `STEM can't be reached: ${error instanceof Away ? error.message : 'the call failed'}`,
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      return await handle(request, env);
    } catch (error) {
      report(error);
      return refuse(502, AWAY);
    }
  },
};
