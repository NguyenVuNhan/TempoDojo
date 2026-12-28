import type { Me } from './session';
import type { SongStatus } from './types';

/** Times are in seconds since 1970. */
export type PersonRow = {
  id: number;
  name: string;
  owner: boolean;
  off: boolean;
  hasCode: boolean;
  devices: number;
  songs: number;
  plays7: number;
  plays30: number;
  lastUsed: number | null;
};
export type Device = { id: number; label: string; made: number; lastUsed: number };
export type PersonSong = {
  /** The split, which other people may have too. */
  id: string;
  title: string;
  artist: string;
  added: number;
  status: SongStatus | 'gone';
  plays: number;
  lastPlayed: number | null;
};
export type PersonDetail = { person: PersonRow; devices: Device[]; songs: PersonSong[] };
export type Split = { id: string; title: string; artist: string; status: SongStatus; people: string[]; bytes: number };
export type SectionCounts = { checked: number; started: number; untouched: number; waiting: number };
export type SectionModelScore = {
  model: string;
  version: string;
  songs: number;
  starts: number;
  found: number;
  missed: number;
  extra: number;
  named: number;
  fixes: number;
};
export type SectionScores = { songs: SectionCounts; models: SectionModelScore[]; verdict: string };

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

  person(id: number): Promise<PersonDetail> {
    return requestJson<PersonDetail>(`/api/people/${id}`);
  },

  splits(): Promise<Split[]> {
    return requestJson<Split[]>('/api/usage/songs');
  },

  sections(): Promise<SectionScores> {
    return requestJson<SectionScores>('/api/sections');
  },

  addPerson(name: string): Promise<{ person: PersonRow; code: string }> {
    return requestJson<{ person: PersonRow; code: string }>('/api/people', jsonInit('POST', { name }));
  },

  /** Ends the old code and signs out every device that used it. */
  newCode(id: number): Promise<{ code: string }> {
    return requestJson<{ code: string }>(`/api/people/${id}/code`, { method: 'POST' });
  },

  switchOff(id: number, off: boolean): Promise<PersonRow> {
    return requestJson<PersonRow>(`/api/people/${id}`, jsonInit('PATCH', { off }));
  },

  removeDevice(id: number, device: number): Promise<void> {
    return requestVoid(`/api/people/${id}/devices/${device}`, { method: 'DELETE' });
  },

  removePerson(id: number): Promise<void> {
    return requestVoid(`/api/people/${id}`, { method: 'DELETE' });
  },
};
