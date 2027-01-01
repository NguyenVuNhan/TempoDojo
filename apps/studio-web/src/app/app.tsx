import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { WebAudioMetronome } from '@tempodojo/audio-web';
import type { Exercise } from '@tempodojo/core-ladder';
import type { PresetRepository } from '@tempodojo/core-metronome';
import type { Song } from '@tempodojo/core-songlab';
import { createStemApi, type StemApi } from '@tempodojo/stem-player';
import {
  createDexieRepositories,
  storageUsage,
  type ArchivePort,
  type AudioRepository,
  type EventRepository,
  type FileRepository,
  type SheetRepository,
  type SongRepository,
  type KvRepository,
  type PrefsRepository,
  type ProgressRepository,
} from '@tempodojo/storage';
import { ExerciseScreen } from '../ladder/ExerciseScreen';
import { LadderScreen } from '../ladder/LadderScreen';
import { useLadder } from '../ladder/useLadder';
import type { PracticeSource } from '@tempodojo/core-practice';
import { MetronomeScreen } from '../metronome/MetronomeScreen';
import type { MetronomeEngineLike } from '../metronome/useMetronome';
import { AppleSoundTip } from '../platform/AppleSoundTip';
import { UpdateBar } from '../platform/UpdateBar';
import { useUpdate, type RegisterSW } from '../platform/useUpdate';
import { usePracticeLog } from '../practice/usePracticeLog';
import { BackupSection } from '../settings/BackupSection';
import { CodeSection } from '../settings/CodeSection';
import { lazyArchive } from '../settings/lazy-archive';
import { StorageLine } from '../settings/StorageLine';
import { GpPlayerScreen } from '../songs/GpPlayerScreen';
import { PdfViewerScreen } from '../songs/PdfViewerScreen';
import { SongsScreen } from '../songs/SongsScreen';
import { AudioPlayerScreen } from '../songs/AudioPlayerScreen';
import type { PlayerFactories } from '../songs/types';
import { useSongs } from '../songs/useSongs';
import { YoutubePlayerScreen } from '../songs/YoutubePlayerScreen';
import { StemSongScreen } from '../stem/StemSongScreen';
import { useSplits } from '../stem/useSplits';
import { useStem } from '../stem/useStem';
import { TodayScreen } from '../today/TodayScreen';
import { StatusSlot } from '../hud/StatusLine';
import { ModeBar } from './ModeBar';
import { PanelWait } from './PanelWait';
import { useLastTab } from './useLastTab';
import './app.css';

export interface AppDeps {
  engine: MetronomeEngineLike;
  presets: PresetRepository;
  kv: KvRepository;
  events: EventRepository;
  progress: ProgressRepository;
  prefs: PrefsRepository;
  sheets?: SheetRepository;
  audio?: AudioRepository;
  songs: SongRepository;
  files: FileRepository;
  /** Song players; when absent the real ones load on first use (alphaTab and pdf.js are large). */
  players?: PlayerFactories;
  stemApi?: StemApi;
  archive?: ArchivePort;
  usage?: () => Promise<{ usedBytes: number; quotaBytes: number } | null>;
  /** Service-worker registration; tests inject a fake. */
  registerSW?: RegisterSW;
}

const loadDefaultPlayers = () => import('../songs/default-players').then((m) => m.defaultPlayers);

let defaultDeps: AppDeps | null = null;
function getDefaultDeps(): AppDeps {
  if (!defaultDeps) {
    const r = createDexieRepositories();
    defaultDeps = {
      engine: new WebAudioMetronome(),
      presets: r.presets,
      kv: r.kv,
      events: r.events,
      progress: r.progress,
      prefs: r.prefs,
      sheets: r.sheets,
      audio: r.audio,
      songs: r.songs,
      files: r.files,
      stemApi: createStemApi(),
      usage: storageUsage,
      archive: lazyArchive(r),
    };
  }
  return defaultDeps;
}

export function App({ deps }: { deps?: AppDeps }) {
  const resolved = useMemo(() => deps ?? getDefaultDeps(), [deps]);
  const [tab, setTabState] = useLastTab(resolved.kv);
  // Bumped after a backup import so every screen re-reads storage.
  const [generation, setGeneration] = useState(0);
  const update = useUpdate(resolved.registerSW);
  const stem = useStem(resolved.kv, resolved.stemApi ?? null);
  return (
    <Session key={generation} resolved={resolved} tab={tab} setTabState={setTabState}
      update={update} stem={stem} onImported={() => setGeneration((g) => g + 1)} />
  );
}

// A restore can reuse every song and exercise ID. Drop the players, split checks
// and cached progress together, keeping device settings and navigation.
function Session({ resolved, tab, setTabState, update, stem, onImported }: {
  resolved: AppDeps;
  tab: ReturnType<typeof useLastTab>[0];
  setTabState: ReturnType<typeof useLastTab>[1];
  update: ReturnType<typeof useUpdate>;
  stem: ReturnType<typeof useStem>;
  onImported: () => void;
}) {
  const [open, setOpen] = useState<Exercise | null>(null);
  const { record: logTransport } = usePracticeLog(resolved.events);
  // Whatever is playing (metronome, exercise or song), from the last transport event; updates wait for Stop.
  const [playing, setPlaying] = useState(false);
  const record = useCallback(
    (type: 'play' | 'stop', source: PracticeSource) => {
      setPlaying(type === 'play');
      logTransport(type, source);
    },
    [logTransport],
  );
  const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
  const metronomeDeps = useMemo(
    () => ({ engine: resolved.engine, repo: resolved.presets }),
    [resolved.engine, resolved.presets],
  );
  const ladderRepos = useMemo(
    () => ({ progress: resolved.progress, prefs: resolved.prefs }),
    [resolved.progress, resolved.prefs],
  );
  const ladder = useLadder(ladderRepos);

  const [players, setPlayers] = useState<PlayerFactories | null>(resolved.players ?? null);
  const playersRef = useRef(players);
  playersRef.current = players;
  const songRepos = useMemo(
    () => ({ songs: resolved.songs, files: resolved.files, sheets: resolved.sheets, audio: resolved.audio, usage: resolved.usage }),
    [resolved.songs, resolved.files, resolved.sheets, resolved.audio, resolved.usage],
  );
  const probe = useCallback(
    async (bytes: Uint8Array) => (playersRef.current ?? (await loadDefaultPlayers())).probeScore(bytes),
    [],
  );
  const inspect = useCallback<NonNullable<PlayerFactories['inspectAudio']>>(async (file, signal) => {
    const { inspectAudio } = playersRef.current ?? (await loadDefaultPlayers());
    if (!inspectAudio) throw new Error('No audio reader');
    return inspectAudio(file, signal);
  }, []);
  const library = useSongs(songRepos, probe, undefined, undefined, inspect);
  const [openSong, setOpenSong] = useState<Song | null>(null);
  const [songRemoved, setSongRemoved] = useState(false);
  const openAudioId = openSong?.kind === 'audio' ? openSong.id : undefined;
  const { watchRemoval } = library;
  useEffect(() => openAudioId ? watchRemoval(openAudioId) : undefined, [openAudioId, watchRemoval]);
  const openAudioRemoved = !!openAudioId && library.loaded && !library.songs.some((song) => song.id === openAudioId);
  useEffect(() => {
    if (openAudioRemoved) {
      setOpenSong(null);
      setSongRemoved(true);
    }
  }, [openAudioRemoved]);
  const splits = useSplits(library, stem, library.loaded && tab === 'songs' && !openSong);
  const [playersFailed, setPlayersFailed] = useState(false);
  useEffect(() => {
    let active = true;
    if (tab === 'songs' && !players) {
      setPlayersFailed(false);
      // Only this import blocks the entire tab. Optional imports handle their own errors.
      void loadDefaultPlayers().then((loaded) => {
        if (active) setPlayers(loaded);
      }, () => {
        if (!active) return;
        setPlayersFailed(true);
        window.dispatchEvent(new Event('tempodojo:load-error'));
      });
    }
    return () => { active = false; };
  }, [tab, players]);

  const setTab = useCallback(
    (next: typeof tab) => {
      setOpen(null);
      setOpenSong(null);
      setSongRemoved(false);
      setTabState(next);
    },
    [setTabState],
  );

  const settingsExtra: ReactNode = (
    <>
      {resolved.archive && (
        <BackupSection
          archive={resolved.archive}
          applyRestore={library.applyRestore}
          onImported={onImported}
        />
      )}
      {stem && <CodeSection stem={stem} />}
      {resolved.usage && <StorageLine usage={resolved.usage} />}
    </>
  );

  // A song section linked to an exercise opens it in Drill.
  const openExerciseFromSong = (ex: Exercise) => {
    setOpenSong(null);
    setTabState('ladder');
    setOpen(ex);
  };

  let screen: ReactNode = null;
  if (tab === 'songs') {
    if (!library.loaded || !players) {
      screen = (
        <PanelWait
          label="Loading songs…"
          announced={playersFailed && !library.failed}
          error={
            library.failed ? 'Your songs couldn’t be read. Please try again.'
              : playersFailed ? 'Part of TempoDojo couldn’t load. Please try again.'
                : undefined
          }
        />
      );
    } else if (!openSong) {
      screen = (
        <SongsScreen
          library={library}
          onOpen={(song) => {
            setSongRemoved(false);
            setOpenSong(song);
          }}
          splits={stem ? splits : undefined}
          notice={songRemoved ? 'This song was removed.' : undefined}
        />
      );
    } else {
      const common = {
        song: openSong,
        library,
        players,
        onBack: () => setOpenSong(null),
        onTransport: record,
      };
      // Where the player screens remember the speeds that were used.
      const { kv } = resolved;
      if (openSong.kind === 'gp') {
        screen = <GpPlayerScreen key={openSong.id} {...common} kv={kv} exercises={ladder.catalogue} onOpenExercise={openExerciseFromSong} />;
      } else if (openSong.kind === 'youtube') {
        screen = stem ? (
          <StemSongScreen
            key={openSong.id}
            {...common}
            kv={kv}
            stem={stem}
            sheets={library.sheets}
            engine={resolved.engine}
            exercises={ladder.catalogue}
            onOpenExercise={openExerciseFromSong}
          />
        ) : (
          <YoutubePlayerScreen
            key={openSong.id}
            {...common}
            kv={kv}
            engine={resolved.engine}
            exercises={ladder.catalogue}
            onOpenExercise={openExerciseFromSong}
          />
        );
      } else if (openSong.kind === 'audio' && resolved.audio) {
        screen = <AudioPlayerScreen key={openSong.id} {...common} kv={kv} audio={resolved.audio}
          exercises={ladder.catalogue} onOpenExercise={openExerciseFromSong} />;
      } else if (openSong.kind === 'pdf') {
        screen = <PdfViewerScreen key={openSong.id} {...common} kv={resolved.kv} />;
      }
    }
  } else if (tab === 'metro') {
    screen = <MetronomeScreen deps={metronomeDeps} onTransport={record} tip={<AppleSoundTip kv={resolved.kv} />} />;
  } else if (!ladder.loaded) {
    screen = null;
  } else if (open) {
    screen = (
      <ExerciseScreen
        key={open.id}
        exercise={open}
        ladder={ladder}
        deps={metronomeDeps}
        onTransport={record}
        onBack={() => setOpen(null)}
      />
    );
  } else if (tab === 'today') {
    screen = (
      <TodayScreen
        ladder={ladder}
        events={resolved.events}
        onOpen={setOpen}
        settingsExtra={settingsExtra}
      />
    );
  } else {
    screen = <LadderScreen ladder={ladder} onOpen={setOpen} />;
  }

  return (
    <div className="shell">
      <ModeBar tab={tab} onChange={setTab} />
      {/* Keyed so each mode opens at its own top instead of the last one's scroll position. */}
      <div key={tab} role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="shell-panel">
        <StatusSlot.Provider value={statusSlot}>{screen}</StatusSlot.Provider>
      </div>
      <UpdateBar ready={update.ready} playing={playing} onUpdate={update.update} onLater={update.later} />
      <div className="status-slot" ref={setStatusSlot} />
    </div>
  );
}

export default App;
