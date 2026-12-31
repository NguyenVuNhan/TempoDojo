import { useEffect, useState } from 'react';
import type { AudioPlayer } from '@tempodojo/stem-player';
import type { AudioRepository } from '@tempodojo/storage';
import { StatusLine } from '../hud/StatusLine';
import { useKeyboardTransport } from '../platform/useKeyboardTransport';
import { useWakeLock } from '../platform/useWakeLock';
import { formatBytes } from '../settings/StorageLine';
import { isAudioSong } from './audio-import';
import { ChooseOriginal } from './ChooseOriginal';
import { formatTime } from './section-marks';
import { SongName } from './SongName';
import { IMPORT_MESSAGES } from './types';
import type { YoutubePlayerScreenProps } from './YoutubePlayerScreen';
import './audio-player.css';

type Props = Omit<YoutubePlayerScreenProps, 'split' | 'engine'> & { audio: AudioRepository };

export function AudioPlayerScreen({ song, audio, library, players, onBack, onTransport, pollMs = 250 }: Props) {
  const [player, setPlayer] = useState<AudioPlayer>();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  const { touch, rename } = library;
  const title = library.songs.find((s) => s.id === song.id)?.title ?? song.title;
  const { openLocal } = players;

  useEffect(() => { void touch(song.id); }, [touch, song.id]);

  useEffect(() => {
    if (missing || !isAudioSong(song)) return;
    let left = false;
    let local: AudioPlayer | undefined;
    void audio.open(song.fileId).then((file) => {
      if (left) return;
      if (!file) return setMissing(true);
      if (!openLocal) return setFailed(true);
      local = openLocal(song, file.source, file.index);
      local.onPlaying(setPlaying);
      local.onError?.(() => setFailed(true));
      setPlayer(local);
    }).catch(() => {
      if (!left) setFailed(true);
    });
    return () => {
      left = true;
      local?.destroy();
    };
  }, [audio, song, openLocal, missing]);

  useEffect(() => {
    if (!player) return;
    setTime(player.time());
    if (!playing) return;
    const source = { kind: 'song' as const, songId: song.id };
    onTransport?.('play', source);
    const timer = window.setInterval(() => setTime(player.time()), pollMs);
    return () => {
      window.clearInterval(timer);
      onTransport?.('stop', source);
    };
  }, [playing, player, song.id, pollMs, onTransport]);

  function toggle() {
    setFailed(false);
    if (playing) player?.pause();
    else player?.play();
  }
  useWakeLock(playing);
  useKeyboardTransport({ toggle, nudge: () => undefined });

  return (
    <main className="hud-screen song-screen local-recording">
      <StatusLine />
      <header className="song-head">
        <button type="button" className="back-button" onClick={onBack}>Back</button>
        <div className="song-id">
          <SongName title={title} onRename={(next) => rename(song.id, next)} />
          {song.audio && <p className="song-sub">
            {song.audio.artist && <span>{song.audio.artist}</span>}
            <span>{formatBytes(song.audio.size)}</span>
          </p>}
        </div>
      </header>
      <div className="recording-body">
        {missing && <ChooseOriginal library={library} songId={song.id} onSaved={() => setMissing(false)} />}
        {player && <>
          <output aria-label="Elapsed time">{formatTime(time)}</output>
          <p className="songs-hint">Saved on this device. Keep your original or make a backup.</p>
        </>}
        {failed && <p role="alert">{IMPORT_MESSAGES['unreadable-audio']}</p>}
      </div>
      {player && <div className="dock">
        <button className="dock-play" type="button" aria-pressed={playing} onClick={toggle}>
          {playing ? 'Pause' : 'Play'}
        </button>
      </div>}
    </main>
  );
}
