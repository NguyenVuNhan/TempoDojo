import { createYouTubePlayer } from '@tempodojo/youtube';
import { patiently } from './api';
import type { SplitPlayer, StemApi, StemSong } from './contract';
import { openSound } from './open-sound';
import { createSplitPlayer } from './split-player';

export function openSplit(el: HTMLElement, song: StemSong, drums: boolean, api: StemApi): SplitPlayer {
  return createSplitPlayer(song, drums, {
    openSound: (onLost) => openSound(api, song, onLost),
    openPicture: () => createYouTubePlayer(el, song.video),
    used: () => void patiently(() => api.used(song.id), { forMs: 30_000 }).catch(() => undefined),
  });
}
