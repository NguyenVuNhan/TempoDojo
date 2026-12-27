import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { onRequest } from '../../../functions/api/stem/[[path]].ts';
import gateway from '../src/gateway.ts';

const {
  STEM_DEV_KEY: STEM_KEY,
  STEM_DEV_PASS_KEY: STEM_PASS_KEY,
  STEM_DEV_NAS: nas = 'http://127.0.0.1:8431',
  STEM_DEV_AWAY: away,
  STEM_DEV_SLOW: slow,
} = process.env;

if (!STEM_KEY || !STEM_PASS_KEY) {
  console.error('Set STEM_DEV_KEY and STEM_DEV_PASS_KEY from a trial folder.');
  process.exit(1);
}

createServer(async (req, res) => {
  const stop = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) stop.abort();
  });
  try {
    const headers = new Headers(req.headers);
    headers.set('CF-Connecting-IP', '127.0.0.1');
    const cookie = req.headers.cookie?.match(/(?:^|;\s*)dev-stem=([^;]*)/);
    headers.delete('Cookie');
    if (cookie) headers.set('Cookie', `__Host-stem=${cookie[1]}`);
    const request = new Request(`http://${req.headers.host}${req.url}`, {
      method: req.method,
      headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : req,
      duplex: 'half',
      signal: stop.signal,
    });
    const env = {
      STEM_KEY,
      STEM_PASS_KEY,
      STEM: {
        fetch: (request) => gateway.fetch(request, env),
      },
      NAS: {
        async fetch(input, init) {
          const signal = AbortSignal.any([stop.signal, init.signal]);
          if (Number(slow) > 0 && input.endsWith('.m4a'))
            await delay(Number(slow), undefined, { signal });
          return fetch(new URL(new URL(input).pathname, nas), { ...init, signal });
        },
      },
    };
    const answer = await onRequest({ request, env: away === '1' ? {} : env });
    res.statusCode = answer.status;
    for (const [name, value] of answer.headers) {
      res.setHeader(
        name,
        name === 'set-cookie'
          ? value.replace(/^__Host-stem=/, 'dev-stem=').replace('; Secure', '')
          : value,
      );
    }
    if (answer.body) await pipeline(answer.body, res);
    else res.end();
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end();
  }
}).listen(8788, '127.0.0.1');
