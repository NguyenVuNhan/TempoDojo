import { useEffect, useRef, useState } from 'react';
import { copyPractice, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { Sheet } from '@tempodojo/ui-kit';
import type { VideoPlayer } from '@tempodojo/youtube';
import type { PlayerFactories } from './types';
import './copy-practice.css';

interface Props {
  songs: Song[];
  to: AudioSong;
  players: PlayerFactories;
  audio: AudioRepository;
  onClose(): void;
  onCopy(song: AudioSong): void;
}

type Marks = [number, number];
const seconds = (t: number) => Number(t.toFixed(3)) + ' s';

export default function CopyPractice(props: Props) {
  const [from, select] = useState<Song>();
  const [videoMarks, setVideoMarks] = useState<Marks>();
  const { songs, onClose } = props;
  return (
    <Sheet open title="Copy practice" doneLabel="Cancel" onClose={onClose}>
      <section className="field copy-practice">
        {!from ? <>
          <h3 className="field-label">Choose a YouTube song</h3>
          <p>Mark the same two beats in both recordings, one near the start and one near the end.</p>
          {songs.filter(s => s.kind === 'youtube' && s.youtubeId).map(song =>
            <button type="button" className="text-button" key={song.id} onClick={() => select(song)}>{song.title}</button>)}
        </> : <Marker key={videoMarks ? 'file' : 'video'} {...props} from={from}
          videoMarks={videoMarks} onVideo={setVideoMarks} />}
      </section>
    </Sheet>
  );
}

// A keyed handoff destroys the plain video before opening the recording.
// Neither marking player participates in practice history, loops or the trainer.
function Marker({ from, to, players: { video, openLocal }, audio, onCopy, onVideo, videoMarks }: Props & {
  from: Song;
  videoMarks?: Marks;
  onVideo(marks: Marks): void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<VideoPlayer>();
  const [failed, setFailed] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [editing, setEditing] = useState<string>();
  const pressed = useRef<number | undefined>(undefined);
  const [first, setFirst] = useState<number>();
  const [invalid, setInvalid] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof copyPractice>>();
  const [ending, setEnding] = useState(0);

  useEffect(() => {
    let left = false;
    let transport: VideoPlayer | undefined;
    let offPlaying: (() => void) | undefined;
    let offError: (() => void) | undefined;
    const fail = () => {
      if (left) return;
      transport?.pause();
      setFailed(true);
    };
    async function open() {
      if (!videoMarks) {
        if (!mount.current || !from.youtubeId) return fail();
        transport = video(mount.current, from.youtubeId);
      } else {
        const file = await audio.open(to.fileId);
        if (left) return;
        if (!file || !openLocal) return fail();
        const local = openLocal(to, file.source, file.index);
        local.setLoop(null);
        local.setGrid([], null, false);
        local.setClick(0);
        local.setRate(1);
        transport = local;
      }
      offError = transport.onError?.(fail);
      offPlaying = transport.onPlaying(setPlaying);
      await transport.ready;
      if (!left) setPlayer(transport);
    }
    void open().catch(fail);
    return () => {
      left = true;
      offPlaying?.();
      offError?.();
      transport?.pause();
      transport?.destroy();
    };
  }, [audio, from.youtubeId, openLocal, to, video, videoMarks]);

  useEffect(() => {
    if (!playing || !player) return;
    const timer = window.setInterval(() => setTime(player.time()), 40);
    return () => window.clearInterval(timer);
  }, [playing, player]);

  function seek(t: number) {
    player?.seek(t);
    setTime(t);
  }
  function mark(t: number) {
    player?.pause();
    setTime(t);
    if (first === undefined) return setFirst(t);
    if (t <= first) return setInvalid(true);
    if (!videoMarks) return onVideo([first, t]);
    const pairs: Marks[] = [[videoMarks[0], first], [videoMarks[1], t]];
    setResult(copyPractice(from, to, pairs, () => crypto.randomUUID()));
    setEnding(videoMarks[1] + first - videoMarks[0]);
    player?.setRate(from.lastPercent / 100);
  }

  const preview = result?.preview;
  const loop = preview?.loop;
  const speed = <p>Speed {to.lastPercent} % → <strong>{from.lastPercent} %</strong>?</p>;
  const speedOnly = <button type="button" className="text-button"
    onClick={() => onCopy({ ...to, lastPercent: from.lastPercent })}>Copy speed only</button>;

  if (failed || result?.drift) return <>
    <p role="alert">{failed ? (videoMarks ? 'The recording can’t play.' : 'The video can’t play.')
      : 'These versions don’t stay together. Copy speed only?'}</p>
    {speed}
    {speedOnly}
  </>;

  if (result && preview && player) return <>
    <h3 className="field-label">Preview · {to.title}</h3>
    <p>{from.title} → {to.title}</p>
    {speed}
    {loop?.kind === 'time' && loop !== to.loop &&
      <p>{to.loop ? 'Replace loop' : 'Set loop'} with {seconds(loop.startSec)} – {seconds(loop.endSec)}?</p>}
    {preview.sections.slice(to.sections.length).map(({ id, name, range }) =>
      range.kind === 'time' && <p key={id}>{name} · {seconds(range.startSec)} – {seconds(range.endSec)}</p>)}
    {result.clipped > 0 && <p role="status">{result.notes.join(' · ')}</p>}
    <button type="button" className="text-button" onClick={() => {
      if (playing) return player.pause();
      seek(Math.max(0, ending - 2));
      player.play();
    }}>{playing ? 'Pause' : 'Preview ending'} · {seconds(playing ? time : ending)}</button>
    <button type="button" className="song-name-save" onClick={() => onCopy(preview)}>Copy practice</button>
  </>;

  return <>
    <h3 className="field-label">{videoMarks ? 'File' : 'YouTube'} · {videoMarks ? to.title : from.title}</h3>
    {!videoMarks && <div className="copy-video" ref={mount} />}
    {player ? <>
      <p aria-live="polite">{first === undefined ? 'Mark a beat near the start.' : 'Mark a later beat near the end.'}
        {videoMarks && ' Match ' + seconds(videoMarks[first === undefined ? 0 : 1]) + ' in the video.'}</p>
      <input type="range" aria-label="Position" min={0} max={player.duration()} step={0.001}
        value={time} onChange={e => seek(e.target.valueAsNumber)} />
      <div className="beat-actions">
        <button type="button" className="text-button" onClick={() => playing ? player.pause() : player.play()}>
          {playing ? 'Pause' : 'Play'}
        </button>
        <label className="num"><span>Seconds</span>
          <input type="number" inputMode="decimal" min={0} max={player.duration()} step="any"
            value={editing ?? time.toFixed(3)} onFocus={() => player.pause()}
            onChange={e => setEditing(e.target.value)}
            onBlur={e => {
              if (editing && e.target.validity.valid) seek(e.target.valueAsNumber);
              setEditing(undefined);
            }} />
        </label>
      </div>
      {invalid && first !== undefined && <p role="alert">Choose a beat after {seconds(first)}.</p>}
      <button type="button" className="song-name-save"
        onPointerDown={() => { pressed.current = playing ? player.time() : undefined; }}
        onClick={e => mark(e.detail && pressed.current !== undefined ? pressed.current : player.time())}>Mark this beat</button>
    </> : <p>Loading…</p>}
    {speed}
    {speedOnly}
  </>;
}
