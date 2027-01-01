import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { copyPractice, FILE_SLACK, markSpacing, type AudioSong, type Song } from '@tempodojo/core-songlab';
import type { AudioRepository } from '@tempodojo/storage';
import { Sheet } from '@tempodojo/ui-kit';
import type { VideoPlayer } from '@tempodojo/youtube';
import type { PlayerFactories } from './types';
import { BeatAdjustment } from './AudioBeatSheet';
import { formatRange, formatTime } from './section-marks';
import './copy-practice.css';

interface Props {
  songs: Song[];
  to: AudioSong;
  players: PlayerFactories;
  audio: AudioRepository;
  onClose(): void;
  onCopy(song: AudioSong): void;
}

const labels = ['Video 1', 'Video 2', 'File 1', 'File 2'];
const preciseTime = (time: number) => {
  const ticks = Math.round(time * 100);
  return formatTime(ticks / 100) + '.' + String(ticks % 100).padStart(2, '0');
};

export default function CopyPractice(props: Props) {
  const [from, select] = useState<Song>();
  const { songs, onClose } = props;
  return (
    <Sheet open title="Copy practice" doneLabel="Cancel" onClose={onClose}>
      <section className="field copy-practice">
        {!from ? <>
          <h3 className="field-label">Choose a YouTube song</h3>
          <p>Mark the same two beats in both recordings, one near the start and one near the end.</p>
          {songs.filter(s => s.kind === 'youtube' && s.youtubeId).map(song =>
            <button type="button" className="text-button" key={song.id} onClick={() => select(song)}>{song.title}</button>)}
        </> : <Alignment {...props} from={from} />}
      </section>
    </Sheet>
  );
}

type AlignmentProps = Props & { from: Song };

function Alignment(props: AlignmentProps) {
  // Video start/end, then file start/end. Editing never clears the other marks.
  const [marks, setMarks] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  const [duration, setDuration] = useState(0);
  const [result, setResult] = useState<ReturnType<typeof copyPractice>>();

  function save(time: number, videoDuration: number) {
    const next = [...marks];
    next[index] = time;
    setMarks(next);
    setDuration(videoDuration);
    setIndex(next.length);
    if (next.length === 4) {
      const [v1, v2, f1, f2] = next;
      setResult(copyPractice(props.from, props.to, [[v1, f1], [v2, f2]], () => crypto.randomUUID(), videoDuration));
    }
  }

  return <Marker key={index < 2 ? 'video' : 'file'} {...props} marks={marks} index={index}
    videoDuration={duration} result={result} save={save} edit={i => {
      setResult(undefined);
      setIndex(i);
    }} />;
}

// A keyed handoff destroys the plain video before opening the recording.
function Marker({ from, to, players: { video, openLocal }, audio, onCopy, marks, index,
  videoDuration, result, save, edit }: AlignmentProps & {
  marks: number[];
  index: number;
  videoDuration: number;
  result?: ReturnType<typeof copyPractice>;
  save(time: number, videoDuration: number): void;
  edit(index: number): void;
}) {
  const isVideo = index < 2;
  const beat = index % 2;
  const heading = useRef<HTMLHeadingElement>(null);
  const mount = useRef<HTMLDivElement>(null);
  const [player, setPlayer] = useState<VideoPlayer>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  // The iframe can still report the old position after a paused seek.
  const chosen = useRef<number | undefined>(undefined);
  const pressed = useRef<number | undefined>(undefined);
  const [invalid, setInvalid] = useState(false);
  const [stalled, setStalled] = useState(false);
  const startTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    let left = false;
    let transport: VideoPlayer | undefined;
    let offPlaying: (() => void) | undefined;
    let offError: (() => void) | undefined;
    const fail = () => {
      if (left) return;
      clearTimeout(startTimer.current);
      transport?.pause();
      setFailed(true);
    };
    async function open() {
      if (isVideo) {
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
      offPlaying = transport.onPlaying(on => {
        if (on) {
          chosen.current = undefined;
          clearTimeout(startTimer.current);
          setStalled(false);
        }
        setPlaying(on);
      });
      await transport.ready;
      if (!left) setPlayer(transport);
    }
    void open().catch(fail);
    return () => {
      left = true;
      clearTimeout(startTimer.current);
      offPlaying?.();
      offError?.();
      transport?.pause();
      transport?.destroy();
    };
  }, [audio, from.youtubeId, openLocal, to, video, isVideo, attempt]);

  const previous = marks[index];
  const rate = result && !result.drift ? from.lastPercent / 100 : 1;
  // Before anyone can touch the new controls: run late, it would take back what they chose.
  useLayoutEffect(() => {
    heading.current?.focus();
    chosen.current = previous;
    setInvalid(false);
    setStalled(false);
    clearTimeout(startTimer.current);
    if (previous !== undefined && player) {
      player.seek(previous);
      setTime(previous);
    }
  }, [index, previous, player, failed]);
  useEffect(() => {
    if (!isVideo) player?.setRate(rate);
  }, [isVideo, player, rate]);

  const duration = isVideo ? player?.duration() ?? 0 : videoDuration;
  const spacing = markSpacing(to, duration);
  function valid(t: number) {
    const other = marks[beat ? index - 1 : index + 1];
    const least = isVideo ? spacing : spacing - FILE_SLACK - 1e-9;
    if (other !== undefined) return spacing > 0 && (beat ? t - other : other - t) >= least;
    // A first beat must leave room for the second one.
    const end = isVideo ? duration : to.audio.frames / 44100;
    return !!beat || !(spacing > 0) || end - t >= least;
  }

  useEffect(() => {
    if (!playing || !player) return;
    const timer = window.setInterval(() => setTime(player.time()), 40);
    return () => window.clearInterval(timer);
  }, [playing, player]);

  function seek(t: number, paused = !playing) {
    chosen.current = paused ? t : undefined;
    player?.seek(t);
    setTime(t);
    setInvalid(false);
  }
  function mark(t: number) {
    clearTimeout(startTimer.current);
    player?.pause();
    setTime(t);
    if (!valid(t)) return setInvalid(true);
    save(t, duration);
  }
  function play(start?: number) {
    if (!player) return;
    if (playing) {
      setTime(player.time());
      return player.pause();
    }
    setStalled(false);
    clearTimeout(startTimer.current);
    startTimer.current = window.setTimeout(() => {
      player.pause();
      setStalled(true);
    }, 10_000);
    if (start !== undefined) seek(start);
    player.play();
  }

  const preview = result?.preview;
  const loop = preview?.loop;
  const ending = result ? marks[1] + marks[2] - marks[0] : 0;
  const previewStart = Math.max(0, ending - 2 * rate);
  const changeSpeed = to.lastPercent !== from.lastPercent;
  const nothingNew = !!preview && !changeSpeed && preview.loop === to.loop &&
    preview.sections.length === to.sections.length;
  const title = failed ? (isVideo ? 'The video can’t play.' : 'The recording can’t play.')
    : result?.drift ? 'These versions don’t stay together.'
    : preview ? 'Preview · ' + to.title
    : (isVideo ? 'YouTube · ' + from.title : 'File · ' + to.title);

  return <>
    <div className="copy-main">
      <h3 ref={heading} tabIndex={-1} className="field-label">{title}</h3>
      {isVideo && !failed && <div className="copy-video" ref={mount} />}
      {!failed && result?.drift && <p>One of the beats may be marked wrong.</p>}
      {!failed && !result && (player ? <div className="copy-controls">
        <p aria-live="polite">Beat {beat + 1} of 2. {isVideo
          ? 'Play the video. Tap when you hear a beat you will recognise, near the ' + (beat ? 'end.' : 'start.')
          : 'Now find the same beat in your file. In the video it was at ' + formatTime(marks[beat]) + '.'}</p>
        <input type="range" aria-label="Position" aria-valuetext={formatTime(time)}
          min={0} max={player.duration()} step={0.001} value={time} onChange={e => seek(e.target.valueAsNumber)} />
        <BeatAdjustment time={time} last={player.duration()} label="Beat time"
          onChange={t => { player.pause(); seek(t, true); }}>{preciseTime(time)}</BeatAdjustment>
        {invalid && !valid(time) && <p role="alert">{beat ? 'Choose a beat nearer the end.' : 'Choose a beat nearer the start.'}</p>}
        <div className="beat-actions">
          <button type="button" className="text-button" onClick={() => play()}>{playing ? 'Pause' : 'Play'}</button>
          <button type="button" className="song-name-save"
            onPointerDown={() => { pressed.current = playing ? player.time() : undefined; }}
            onClick={e => mark(e.detail && pressed.current !== undefined ? pressed.current :
              chosen.current ?? player.time())}>Mark this beat</button>
        </div>
      </div> : <p>Loading…</p>)}
      {!failed && result && !result.drift && preview && <>
        <p>{from.title} → {to.title}</p>
        {loop?.kind === 'time' && loop !== to.loop &&
          <p>{to.loop ? 'Replace loop' : 'Set loop'} with {formatRange(loop.startSec, loop.endSec)}?</p>}
        {preview.sections.slice(to.sections.length).map(({ id, name, range }) =>
          range.kind === 'time' && <p key={id}>{name} · {formatRange(range.startSec, range.endSec)}</p>)}
        {result.clipped > 0 && <p role="status">{result.notes.join(' · ')}</p>}
        <p>Check: you should hear your second beat {ending >= 2 * rate ? 'after 2 seconds.' : 'near the start.'}</p>
        <button type="button" className="text-button" disabled={!player} onClick={() => play(previewStart)}>
          {playing ? 'Pause' : 'Preview ending'} · {formatTime(playing ? time : ending)}
        </button>
      </>}
      {stalled && <p role="alert">{isVideo
        ? "The video didn't start. Check your connection, then press Play again."
        : "The recording didn't start. Try again."}</p>}
    </div>
    <div className="copy-summary">
      {marks.length > 0 && <div className="copy-marks">
        {marks.map((t, i) => <div key={labels[i]}>
          <span>{labels[i]} · {preciseTime(t)}</span>
          <button type="button" className="text-button" aria-label={'Mark again · ' + labels[i]}
            onClick={() => {
              player?.pause();
              if (failed) {
                setFailed(false);
                setPlayer(undefined);
                setPlaying(false);
                setAttempt(attempt + 1);
              }
              edit(i);
            }}>Mark again</button>
        </div>)}
      </div>}
      {changeSpeed && <p>Speed {to.lastPercent} % → <strong>{from.lastPercent} %</strong>?</p>}
      {!failed && preview && !result.drift
        ? nothingNew ? <p role="status">Nothing new to copy.</p> : <button type="button" className="song-name-save" onClick={() => onCopy(preview)}>Copy practice</button>
        : changeSpeed && <button type="button" className="text-button"
          onClick={() => onCopy({ ...to, lastPercent: from.lastPercent })}>Copy speed only</button>}
    </div>
  </>;
}
