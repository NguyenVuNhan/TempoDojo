import { afterEach, describe, expect, test, vi } from 'vitest';
import { accounts, type PersonRow } from './accounts';
import { onSignedOut } from './session';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetchJson(body: unknown, status = 200) {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubFetchEmpty(status = 204) {
  const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('accounts', () => {
  test('me fetches GET /api/me and returns me and needsSetup', async () => {
    const fetchMock = stubFetchJson({ me: null, needsSetup: true });
    await expect(accounts.me()).resolves.toEqual({ me: null, needsSetup: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/me', undefined);

    const signedIn = { name: 'Alice', owner: true };
    stubFetchJson({ me: signedIn, needsSetup: false });
    await expect(accounts.me()).resolves.toEqual({ me: signedIn, needsSetup: false });
  });

  test('setup posts code, name, and password to /api/setup', async () => {
    const me = { name: 'Owner', owner: true };
    const fetchMock = stubFetchJson(me);
    await expect(accounts.setup('abc-123', 'Owner', 'longpassword')).resolves.toEqual(me);
    expect(fetchMock).toHaveBeenCalledWith('/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: 'abc-123', name: 'Owner', password: 'longpassword' }),
    });
  });

  test('signIn posts name and password to /api/sign-in', async () => {
    const me = { name: 'Alice', owner: false };
    const fetchMock = stubFetchJson(me);
    await expect(accounts.signIn('Alice', 'secretpass')).resolves.toEqual(me);
    expect(fetchMock).toHaveBeenCalledWith('/api/sign-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Alice', password: 'secretpass' }),
    });
  });

  test('signOut posts to /api/sign-out', async () => {
    const fetchMock = stubFetchEmpty(204);
    await expect(accounts.signOut()).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/sign-out', { method: 'POST' });
  });

  test('checkLink posts secret to /api/join/check', async () => {
    const fetchMock = stubFetchJson({ name: 'Sam' });
    await expect(accounts.checkLink('tok-1')).resolves.toEqual({ name: 'Sam' });
    expect(fetchMock).toHaveBeenCalledWith('/api/join/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: 'tok-1' }),
    });
  });

  test('join posts secret and password to /api/join', async () => {
    const me = { name: 'Sam', owner: false };
    const fetchMock = stubFetchJson(me);
    await expect(accounts.join('tok-1', '1234567890')).resolves.toEqual(me);
    expect(fetchMock).toHaveBeenCalledWith('/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: 'tok-1', password: '1234567890' }),
    });
  });

  const SAM: PersonRow = {
    id: 7, name: 'Sam', owner: false, off: false, hasCode: true, devices: 1, songs: 2, plays7: 3, plays30: 4, lastUsed: 5,
  };

  test('people gets GET /api/people', async () => {
    const fetchMock = stubFetchJson([SAM]);
    await expect(accounts.people()).resolves.toEqual([SAM]);
    expect(fetchMock).toHaveBeenCalledWith('/api/people', undefined);
  });

  test('person gets GET /api/people/{id}', async () => {
    const detail = { person: SAM, devices: [], songs: [] };
    const fetchMock = stubFetchJson(detail);
    await expect(accounts.person(7)).resolves.toEqual(detail);
    expect(fetchMock).toHaveBeenCalledWith('/api/people/7', undefined);
  });

  test('splits gets GET /api/usage/songs', async () => {
    const fetchMock = stubFetchJson([]);
    await expect(accounts.splits()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledWith('/api/usage/songs', undefined);
  });

  test('addPerson posts name to /api/people', async () => {
    const result = { person: SAM, code: '7K3M-9QXA-4TBN-R2WD' };
    const fetchMock = stubFetchJson(result);
    await expect(accounts.addPerson('Sam')).resolves.toEqual(result);
    expect(fetchMock).toHaveBeenCalledWith('/api/people', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Sam' }),
    });
  });

  test('newCode posts to /api/people/{id}/code', async () => {
    const fetchMock = stubFetchJson({ code: '7K3M-9QXA-4TBN-R2WD' });
    await expect(accounts.newCode(7)).resolves.toEqual({ code: '7K3M-9QXA-4TBN-R2WD' });
    expect(fetchMock).toHaveBeenCalledWith('/api/people/7/code', { method: 'POST' });
  });

  test('switchOff patches /api/people/{id}', async () => {
    const fetchMock = stubFetchJson({ ...SAM, off: true });
    await expect(accounts.switchOff(7, true)).resolves.toEqual({ ...SAM, off: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/people/7', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ off: true }),
    });
  });

  test('removeDevice sends DELETE /api/people/{id}/devices/{device}', async () => {
    const fetchMock = stubFetchEmpty(204);
    await expect(accounts.removeDevice(7, 3)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/people/7/devices/3', { method: 'DELETE' });
  });

  test('removePerson sends DELETE /api/people/{id}', async () => {
    const fetchMock = stubFetchEmpty(204);
    await expect(accounts.removePerson(7)).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith('/api/people/7', { method: 'DELETE' });
  });

  test('throws Error(detail) from JSON responses without calling reportSignedOut', async () => {
    const listener = vi.fn();
    const unsubscribe = onSignedOut(listener);
    try {
      stubFetchJson({ detail: "That name and password don't match." }, 401);
      await expect(accounts.signIn('Alice', 'wrong')).rejects.toThrow(
        "That name and password don't match.",
      );
      await expect(accounts.people()).rejects.toThrow("That name and password don't match.");
      await expect(accounts.removePerson(3)).rejects.toThrow("That name and password don't match.");
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  test('falls back to status text or status code when error body is not JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('boom', { status: 502, statusText: 'Bad Gateway' })),
    );
    await expect(accounts.me()).rejects.toThrow('Bad Gateway');

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('boom', { status: 500 })),
    );
    await expect(accounts.people()).rejects.toThrow('Request failed (500)');
  });

  test('throws plain connection error when fetch rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const message = "Can't reach the app. Check your connection.";
    await expect(accounts.me()).rejects.toThrow(message);
    await expect(accounts.signIn('Alice', 'secret')).rejects.toThrow(message);
    await expect(accounts.signOut()).rejects.toThrow(message);
    await expect(accounts.removePerson(1)).rejects.toThrow(message);
  });
});
