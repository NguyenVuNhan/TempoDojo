/** Cloudflare runs this for /api/stem/ on TempoDojo's address. Everything is decided in apps/stem-gateway. */
interface Context {
  request: Request;
  env: { STEM?: { fetch(request: Request): Promise<Response> } };
}

export async function onRequest({ request, env }: Context): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set('X-Stem-Client', request.headers.get('CF-Connecting-IP') ?? '');
  try {
    if (env.STEM)
      return await env.STEM.fetch(new Request(request, { headers }));
  } catch {
    console.error('The link to stem-gateway failed.');
  }
  // Previews of TempoDojo have no link to STEM.
  return Response.json(
    { detail: "STEM can't be reached right now." },
    { status: 502, headers: { 'Cache-Control': 'no-store' } },
  );
}
