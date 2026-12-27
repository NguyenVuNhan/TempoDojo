import type { PlayerEngine } from './audio/engine';

export type SoundEngine = Pick<
  PlayerEngine,
  | 'playing'
  | 'buffering'
  | 'play'
  | 'pause'
  | 'seek'
  | 'position'
  | 'setSpeed'
  | 'setGains'
  | 'setLoop'
  | 'dispose'
  | 'addEventListener'
  | 'removeEventListener'
> & { readonly context: { resume(): Promise<void> } };
