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
  | 'setBeats'
  | 'setClick'
  | 'dispose'
  | 'addEventListener'
  | 'removeEventListener'
> & { readonly context: { resume(): Promise<void> } };

export type LocalSoundEngine = SoundEngine & Pick<PlayerEngine, 'setCountIn'>;
