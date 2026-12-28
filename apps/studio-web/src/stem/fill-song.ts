import { feltBeats, feltBpm, songBpm, type StemSong } from '@tempodojo/stem-player';

export function foundIn(answer: StemSong) {
  const artist = answer.artist.trim();
  const title = answer.title.trim();
  const prepend = artist && title && !title.toLowerCase().includes(artist.toLowerCase());
  return {
    title: prepend ? `${artist} - ${title}` : title,
    bpm: feltBpm(feltBeats(answer.beats)),
    countedBpm: songBpm(answer.beats),
  };
}
