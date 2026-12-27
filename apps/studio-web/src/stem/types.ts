import type { StemApi } from '@tempodojo/stem-player';

export type StemAccess =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'on'; name: string }
  | { kind: 'signed-out' };

export interface Stem {
  access: StemAccess;
  api: StemApi;
  /** Rejects with a StemError. */
  activate(code: string): Promise<void>;
  /** Rejects with a StemError. The device then stays active. */
  turnOff(): Promise<void>;
  /** Call this when any call fails with 'signed-out'. */
  signedOut(): void;
}
