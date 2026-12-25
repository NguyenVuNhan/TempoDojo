import type { Me } from './session';

export type PersonRow = { id: number; name: string; owner: boolean; joined: boolean };

function messageFromJson(text: string): string | null {
  try {
    const body = JSON.parse(text) as { detail?: unknown };
    return typeof body?.detail === 'string' && body.detail ? body.detail : null;
  } catch {
    return null;
  }
}

export class Refused extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function errorFrom(response: Response): Promise<Error> {
  const detail = messageFromJson(await response.text());
  return new Refused(detail ?? (response.statusText || `Request failed (${response.status})`), response.status);
}

const UNREACHABLE = "Can't reach the app. Check your connection.";

async function send(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch {
    throw new Error(UNREACHABLE);
  }
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await send(url, init);
  if (!response.ok) throw await errorFrom(response);
  return (await response.json()) as T;
}

async function requestVoid(url: string, init?: RequestInit): Promise<void> {
  const response = await send(url, init);
  if (!response.ok) throw await errorFrom(response);
}

export const accounts = {
  me(): Promise<{ me: Me | null; needsSetup: boolean }> {
    return requestJson<{ me: Me | null; needsSetup: boolean }>('/api/me');
  },

  setup(code: string, name: string, password: string): Promise<Me> {
    return requestJson<Me>('/api/setup', jsonInit('POST', { code, name, password }));
  },

  signIn(name: string, password: string): Promise<Me> {
    return requestJson<Me>('/api/sign-in', jsonInit('POST', { name, password }));
  },

  signOut(): Promise<void> {
    return requestVoid('/api/sign-out', { method: 'POST' });
  },

  checkLink(secret: string): Promise<{ name: string }> {
    return requestJson<{ name: string }>('/api/join/check', jsonInit('POST', { secret }));
  },

  join(secret: string, password: string): Promise<Me> {
    return requestJson<Me>('/api/join', jsonInit('POST', { secret, password }));
  },

  people(): Promise<PersonRow[]> {
    return requestJson<PersonRow[]>('/api/people');
  },

  addPerson(name: string): Promise<{ person: PersonRow; link: string }> {
    return requestJson<{ person: PersonRow; link: string }>(
      '/api/people',
      jsonInit('POST', { name }),
    );
  },

  newLink(id: number): Promise<{ link: string }> {
    return requestJson<{ link: string }>(`/api/people/${id}/link`, { method: 'POST' });
  },

  removePerson(id: number): Promise<void> {
    return requestVoid(`/api/people/${id}`, { method: 'DELETE' });
  },
};
