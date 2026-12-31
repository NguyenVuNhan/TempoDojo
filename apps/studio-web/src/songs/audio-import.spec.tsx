import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AudioSong } from '@tempodojo/core-songlab';
import type { ProbedAudio } from '@tempodojo/stem-player';
import { createDexieRepositories, exportBackup, importBackup, readBackup } from '@tempodojo/storage';
import { App } from '../app/app';
import { FakeEngine } from '../metronome/test-utils';
import { fakeFactories, songRow } from './test-utils';
import { SongsScreen } from './SongsScreen';
import { useSongs } from './useSongs';

const recording = (name = 'tone.pdf') => new File(['RIFF....WAVEfmt '], name);
const probe: ProbedAudio = {
  title: 'My recording',
  info: { format: 'wav', size: 16, sha256: 'a'.repeat(64), frames: 44100, artist: 'Drummer', oneSec: null, countIn: false },
  index: { version: 1, rate: 44100, delay: 0, padding: 0, points: [] },
};
const loop = { kind: 'time', startSec: 0, endSec: 1 } as const;
const saved: AudioSong = {
  ...songRow('saved'), title: 'Renamed', kind: 'audio', audio: probe.info, fileId: 'original',
  youtubeId: null, lastPercent: 80, loop,
  sections: [{ id: '1', name: 'Intro', range: loop, fromFile: false, exerciseId: null, bestCleanPercent: 70 }],
};

let repos: ReturnType<typeof createDexieRepositories>;
beforeEach(() => {
  vi.stubEnv('VITE_AUDIO_FILES', '1');
  repos = createDexieRepositories(crypto.randomUUID());
});
afterEach(async () => {
  cleanup();
  vi.unstubAllEnvs();
  await repos.db.delete();
});

async function setup() {
  const { factories, video } = fakeFactories();
  const inspectAudio = vi.fn(async (_file: File, _signal: AbortSignal) => probe);
  const openLocal = vi.fn(() => Object.assign(video, {
    setGrid: vi.fn(), setClick: vi.fn(), setLoop: vi.fn(), onCount: () => vi.fn(), onLoopPass: () => vi.fn(),
  }));
  const usage = vi.fn(async () => ({ usedBytes: 0, quotaBytes: 10000 }));
  const deps = { ...repos, engine: new FakeEngine(), players: { ...factories, inspectAudio, openLocal }, usage,
    backup: { exportBackup: () => exportBackup(repos), readBackup, importBackup: (data: Awaited<ReturnType<typeof readBackup>>) => importBackup(repos, data) },
  };
  const mount = async () => {
    const view = render(<App deps={deps} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Song' }));
    await screen.findByText('Add song');
    return view;
  };
  const view = await mount();
  return { ...view, mount, usage, inspectAudio, video, openLocal, factories };
}

function pick(file?: File, label = 'Choose a file') {
  if (label === 'Choose a file') fireEvent.click(screen.getByText('Add song'));
  fireEvent.change(screen.getByLabelText(label), { target: { files: file ? [file] : [] } });
}

it('onePicker with no type filter, including when selection is cancelled', async () => {
  await setup();
  pick();
  expect(document.querySelectorAll('input[type=file]')).toHaveLength(1);
  expect(screen.getByLabelText('Choose a file').hasAttribute('accept')).toBe(false);
  expect(screen.getByText('MP3, WAV, Guitar Pro, MusicXML or PDF')).toBeTruthy();
  expect(await repos.songs.list()).toEqual([]);
});

it('hides audio rows and keeps the old picker with the trial off', async () => {
  vi.stubEnv('VITE_AUDIO_FILES', undefined);
  await repos.songs.put(saved);
  const { inspectAudio } = await setup();
  expect(screen.queryByText('Renamed')).toBeNull();
  pick(recording('tone.wav'));
  expect(screen.getByLabelText('Choose a file').hasAttribute('accept')).toBe(false);
  expect(screen.getByText('Guitar Pro, MusicXML or PDF')).toBeTruthy();
  expect((await screen.findByRole('alert')).textContent).toContain('TempoDojo opens Guitar Pro');
  expect(inspectAudio).not.toHaveBeenCalled();
});

it('firstSaveOffline reads slices, survives reload and plays locally until leaving', async () => {
  const { mount, unmount, video, factories } = await setup();
  const file = recording();
  const whole = vi.fn(() => { throw new Error('whole recording'); });
  Object.defineProperty(file, 'arrayBuffer', { value: whole });
  pick(file);
  await screen.findByText('My recording');
  expect(whole).not.toHaveBeenCalled();
  expect(await repos.files.all()).toEqual([]);
  expect(await repos.db.audioBlocks.count()).toBe(1);
  unmount();
  await mount();
  fireEvent.click(await screen.findByText('My recording'));
  expect(await screen.findByText('Saved on this device. Keep your original or make a backup.')).toBeTruthy();
  expect(screen.getByText(/Drummer/)).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: 'Play' }));
  expect(video.play).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
  expect(video.pause).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('Back'));
  expect(video.destroy).toHaveBeenCalledOnce();
  expect(factories.pdf).not.toHaveBeenCalled();
});

it('wrongOriginal leaves restored practice intact, then reconnects renamed bytes', async () => {
  await repos.songs.put(saved);
  const { inspectAudio } = await setup();
  await screen.findByText('Choose the original recording to play this song.');
  inspectAudio.mockResolvedValueOnce({ ...probe, info: { ...probe.info, sha256: 'b'.repeat(64) } });
  pick(recording(), 'Choose original');
  expect((await screen.findByRole('alert')).textContent).toBe('That’s a different file. Your practice is unchanged.');
  expect(await repos.songs.get(saved.id)).toEqual(saved);
  expect(await repos.db.audioBlocks.count()).toBe(0);
  pick(recording('new.wav'), 'Choose original');
  await waitFor(() => expect(screen.queryByText('Reading file…')).toBeNull());
  expect(screen.queryByText('Choose original')).toBeNull();
  expect(await repos.songs.get(saved.id)).toEqual({ ...saved, fileName: 'new.wav' });
  expect(await repos.audio.open(saved.fileId)).toBeTruthy();
});

it('duplicateDigest opens the existing song even when its file is missing', async () => {
  await repos.songs.put(saved);
  await setup();
  pick(recording('copy.wav'));
  fireEvent.click(await screen.findByText('Open existing song'));
  await screen.findByLabelText('Rename Renamed');
  expect(await screen.findByText('Choose original')).toBeTruthy();
  expect(await repos.songs.list()).toHaveLength(1);
});

it('opens a duplicate added in another tab after this library loaded', async () => {
  await setup();
  await repos.songs.put(saved);
  pick(recording('added-elsewhere.wav'));
  fireEvent.click(await screen.findByText('Open existing song'));
  expect(await screen.findByLabelText('Rename Renamed')).toBeTruthy();
});

it.each([
  ['Damaged', 'We couldn’t read this recording. Try an MP3 or a PCM WAV.'],
  ['Choose a recording of three hours or less. This recording is 10801 seconds long.',
    'Choose a recording of three hours or less. This recording is 10801 seconds long.'],
])('reports decoder failure without publishing a row (%s)', async (message, expected) => {
  const { inspectAudio } = await setup();
  inspectAudio.mockRejectedValueOnce(new Error(message));
  pick(recording());
  expect((await screen.findByRole('alert')).textContent).toBe(expected);
  expect(await repos.songs.list()).toEqual([]);
});

it('partialQuota handles a full disk after the estimate', async () => {
  vi.spyOn(repos.db.audioBlocks, 'add').mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'));
  await setup();
  pick(recording());
  expect((await screen.findByRole('alert')).textContent).toBe('There isn’t enough room. Free up 16 bytes and try again.');
  expect(await repos.db.audioFiles.count()).toBe(0);
  expect(await repos.songs.list()).toEqual([]);
});

it('checks remaining space before the first write', async () => {
  const { usage } = await setup();
  usage.mockResolvedValue({ usedBytes: 96, quotaBytes: 100 });
  const save = vi.spyOn(repos.audio, 'save');
  pick(recording());
  expect((await screen.findByRole('alert')).textContent).toBe('There isn’t enough room. Free up 12 bytes and try again.');
  expect(save).not.toHaveBeenCalled();
});

it.each(['%PDF-1.7', 'PK\x03\x04', 'BCFZ', 'BCFS', '\x18FICHIER GUITAR PRO v5.00', '<?xml version="1.0"?><score-partwise/>'])('scoreStillOpens by content %s', async (header) => {
  const { inspectAudio, factories } = await setup();
  pick(new File([header], 'score.mp3', { type: 'audio/mpeg' }));
  await screen.findByText(header.startsWith('%PDF') ? 'score' : 'Back in Black');
  expect(inspectAudio).not.toHaveBeenCalled();
  if (!header.startsWith('%PDF')) expect(factories.probeScore).toHaveBeenCalledOnce();
});

it.each(['Cancel', 'unmount'])('aborts inspection on %s', async (action) => {
  const { inspectAudio, unmount } = await setup();
  inspectAudio.mockImplementationOnce((_, signal) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  }));
  pick(recording());
  await waitFor(() => expect(inspectAudio).toHaveBeenCalledOnce());
  expect(screen.getByText('Reading file…')).toBeTruthy();
  if (action === 'Cancel') fireEvent.click(screen.getByText('Cancel'));
  else unmount();
  expect(inspectAudio.mock.calls[0][1].aborted).toBe(true);
  expect(await repos.songs.list()).toEqual([]);
});

it.each([true, false])('warns about omitted music only with audio rows (has audio %s)', async (hasAudio) => {
  if (hasAudio) await repos.songs.put(saved);
  await setup();
  fireEvent.click(screen.getByRole('tab', { name: 'Today' }));
  fireEvent.click(await screen.findByText('Weekly target'));
  await screen.findByText('Export backup');
  expect(!!screen.queryByText('Music is not included yet. Keep your originals.')).toBe(hasAudio);
});

it('rejects oversized audio before inspection and reports the actual size', async () => {
  const { inspectAudio } = await setup();
  const file = recording();
  Object.defineProperty(file, 'size', { value: 300000001 });
  pick(file);
  expect((await screen.findByRole('alert')).textContent).toMatch(/Choose a file of 300 MB or less.*300000001/);
  expect(inspectAudio).not.toHaveBeenCalled();
});

it('asks before local deletion and never forgets via STEM', async () => {
  await repos.audio.save(saved, recording(), probe.index, undefined, new AbortController().signal);
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  const splits = { view: vi.fn(() => ({ kind: 'none' as const })), ask: vi.fn(), forget: vi.fn() };
  const { factories } = fakeFactories();
  function Library() {
    const library = useSongs(repos, factories.probeScore);
    return <SongsScreen library={library} onOpen={vi.fn()} confirm={confirm} splits={splits} />;
  }
  render(<Library />);
  fireEvent.click(await screen.findByLabelText('Remove Renamed'));
  expect(await repos.db.audioBlocks.count()).toBe(1);
  fireEvent.click(screen.getByLabelText('Remove Renamed'));
  await waitFor(async () => expect(await repos.db.audioBlocks.count()).toBe(0));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(splits.forget).not.toHaveBeenCalled();
});

it('says plainly that the audio reader did not load', async () => {
  const { inspectAudio } = await setup();
  inspectAudio.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'PartNotLoaded' }));
  pick(recording());
  expect((await screen.findByRole('alert')).textContent)
    .toBe('This part of TempoDojo didn’t load. Check your connection and try again.');
});
