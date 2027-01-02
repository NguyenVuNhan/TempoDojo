import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { FoundSection, FoundSections, Section, Song } from '@tempodojo/core-songlab';
import { FakeEngine } from '../metronome/test-utils';
import { StemSongScreen } from '../stem/StemSongScreen';
import { FakeSplitPlayer, fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import type { FoundTools } from '../stem/useFoundSections';
import { fakeFactories, songRow } from './test-utils';
import type { SongLibrary, StemLibrary } from './types';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const songPlayerCss = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');
const fillScreenCss = readFileSync(resolve(import.meta.dirname, 'fill-screen.css'), 'utf8');

function makeParts(count: number): FoundSection[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `s${i + 1}`,
    start: i * 15,
    kind: i === 0 ? 'intro' : i % 2 === 1 ? 'verse' : 'chorus',
  }));
}

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  const list = patch.list ?? [
    { id: 's1', start: 0, kind: 'intro' },
    { id: 's2', start: 20.14, kind: 'verse' },
    { id: 's3', start: 48.26, kind: 'chorus' },
  ];
  return {
    state: 'ready',
    run: 'run-1',
    list,
    drums: { changes: [24], fills: [[16, 19]] },
    mine: null,
    shift: 0,
    duration: 120,
    beats: Array.from({ length: 121 }, (_, i) => [i, (i % 4 === 0 ? 1 : 0) as 0 | 1]),
    unsent: [],
    undo: [],
    ...patch,
  };
}

function makeTools(found: FoundSections | null): FoundTools {
  return {
    found,
    change: vi.fn(),
    undo: vi.fn(),
    right: vi.fn(),
    look: vi.fn(),
  };
}

function fakeLibrary(song: Song): SongLibrary {
  return {
    loaded: true,
    songs: [song],
    importFile: vi.fn(),
    addYoutube: vi.fn(),
    rename: vi.fn(async () => undefined),
    update: vi.fn(async () => undefined),
    remove: vi.fn(),
    touch: vi.fn(async () => undefined),
    file: vi.fn(async () => undefined),
  };
}

const ownSection: Section = {
  id: 'own-1',
  name: 'My riff',
  range: { kind: 'time', startSec: 12, endSec: 28 },
  bestCleanPercent: 80,
  exerciseId: null,
  fromFile: false,
};

interface SetupOptions {
  withSplit?: boolean;
  song?: Partial<Song>;
  finding?: FoundTools;
}

async function setup(opts: SetupOptions = {}) {
  const song = songRow('y', {
    title: 'Ophelia',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    ...opts.song,
  });
  const library = fakeLibrary(song);
  const f = fakeFactories();
  const engine = new FakeEngine();
  const splitPlayer = new FakeSplitPlayer();
  const split = opts.withSplit
    ? {
        open: vi.fn(() => splitPlayer),
        drums: false,
        hasBeats: true,
        onDrums: vi.fn(),
        onNormal: vi.fn(),
        onLost: vi.fn(),
        onEnterCode: vi.fn(),
      }
    : undefined;

  const r = render(
    <YoutubePlayerScreen
      song={song}
      library={library}
      players={f.factories}
      engine={engine}
      exercises={[]}
      onBack={vi.fn()}
      onOpenExercise={vi.fn()}
      pollMs={10}
      split={split}
      finding={opts.finding}
    />,
  );

  await act(async () => undefined);
  await waitFor(() =>
    expect(screen.getByRole('slider', { name: 'Loop end B' }).getAttribute('aria-valuemax')).toBe('240'),
  );

  return { ...f, song, library, engine, splitPlayer, split, rerender: r.rerender, unmount: r.unmount };
}

function describedText(button: HTMLElement): string | null {
  const id = button.getAttribute('aria-describedby');
  return id ? document.getElementById(id)?.textContent ?? null : null;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('YoutubePlayerScreen Sections button in Song options and All settings', () => {
  const buttonCases: { name: string; found: FoundSections | null; own: Section[]; expected: string }[] = [
    {
      name: 'found, untouched (13 parts)',
      found: makeFound({ list: makeParts(13) }),
      own: [],
      expected: 'STEM found 13 parts · not checked yet',
    },
    {
      name: 'found, untouched (1 part)',
      found: makeFound({ list: makeParts(1) }),
      own: [],
      expected: 'STEM found 1 part · not checked yet',
    },
    {
      name: 'corrected',
      found: makeFound({
        list: makeParts(13),
        mine: { base: 'run-1', list: makeParts(13), checked: false, changedAt: 10 },
      }),
      own: [],
      expected: '13 parts · corrected, not checked yet',
    },
    {
      name: 'checked',
      found: makeFound({
        list: makeParts(13),
        mine: { base: 'run-1', list: makeParts(13), checked: true, changedAt: 10 },
      }),
      own: [],
      expected: '13 parts · checked by you',
    },
    {
      name: 'waiting without own',
      found: makeFound({ state: 'waiting', run: null, list: [] }),
      own: [],
      expected: "STEM hasn't looked yet",
    },
    {
      name: 'waiting with own',
      found: makeFound({ state: 'waiting', run: null, list: [] }),
      own: [ownSection, { ...ownSection, id: 'own-2', name: 'Bridge' }],
      expected: "STEM hasn't looked yet · 2 of your own",
    },
    {
      name: 'none without own',
      found: makeFound({ state: 'none', run: null, list: [] }),
      own: [],
      expected: "STEM couldn't find parts",
    },
    {
      name: 'none with own',
      found: makeFound({ state: 'none', run: null, list: [] }),
      own: [ownSection, { ...ownSection, id: 'own-2', name: 'Bridge' }],
      expected: "STEM couldn't find parts · 2 of your own",
    },
    {
      name: 'no STEM with own',
      found: null,
      own: [ownSection, { ...ownSection, id: 'own-2', name: 'Bridge' }],
      expected: '2 of your own',
    },
    {
      name: 'no STEM without own',
      found: null,
      own: [],
      expected: 'Save a loop as a section',
    },
  ];

  it.each(buttonCases)('shows "$expected" in both Song options and All settings ($name)', async ({ found, own, expected }) => {
    const { unmount } = await setup({
      withSplit: true,
      song: { sections: own },
      finding: found ? makeTools(found) : undefined,
    });

    // Song options
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    const optDialog = screen.getByRole('dialog', { name: 'Song options' });
    const optBtn = within(optDialog).getByRole('button', { name: 'Sections' });
    expect(optBtn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(describedText(optBtn)).toBe(expected);
    fireEvent.click(within(optDialog).getByRole('button', { name: 'Done' }));

    // All settings (in fullscreen)
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    const allDialog = screen.getByRole('dialog', { name: 'All settings' });
    const allBtn = within(allDialog).getByRole('button', { name: 'Sections' });
    expect(allBtn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(describedText(allBtn)).toBe(expected);

    unmount();
  });

  it('has no other button on the page that opens Sections', async () => {
    await setup({ withSplit: true, finding: makeTools(makeFound()) });
    expect(screen.queryByRole('button', { name: /Sections/i })).toBeNull();

    // In fullscreen the section name opens a list over the video, not the Sections sheet.
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: /Sections/i }));
    expect(screen.getByRole('group', { name: 'Sections' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('YoutubePlayerScreen docked Sections sheet, focus, and video stability', () => {
  it.each(['inside', 'outside'])('consumes Escape %s the docked column before leaving fullscreen', async (where) => {
    await setup({ withSplit: true, finding: makeTools(makeFound()) });
    const main = screen.getByRole('main');
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    const settings = screen.getByRole('button', { name: 'All settings' });
    fireEvent.click(settings);
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    const target = where === 'inside' ? screen.getByRole('button', { name: 'Done' }) : settings;
    target.focus();
    expect(fireEvent.keyDown(target, { key: 'Escape' })).toBe(false);
    expect(main.getAttribute('data-docked')).toBeNull();
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(document.activeElement).toBe(settings);
    fireEvent.keyDown(settings, { key: 'Escape' });
    expect(main.getAttribute('data-fill')).toBeNull();
  });

  it('opens docked from Song options, restores focus to Song options on Done and Escape, and never moves or reloads the video', async () => {
    const { factories } = await setup({ finding: makeTools(makeFound()) });
    const main = screen.getByRole('main');
    const videoBox = document.querySelector('.yt-video-box') as HTMLElement;
    const slot = document.querySelector('.yt-video-slot') as HTMLElement;
    expect(factories.video).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));

    expect(screen.queryByRole('dialog', { name: 'Song options' })).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    expect(dialog.getAttribute('aria-modal')).toBeNull();
    expect(dialog.getAttribute('data-docked')).toBe('true');
    expect(main.getAttribute('data-docked')).toBe('true');

    // Only the player slot lies inside .yt-video-box, and it is the exact same node.
    expect(videoBox.children).toHaveLength(1);
    expect(videoBox.firstElementChild).toBe(slot);
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(factories.video).toHaveBeenCalledTimes(1);

    // Close via Done -> focus returns to Song options (More).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog', { name: 'Sections' })).toBeNull();
    expect(main.getAttribute('data-docked')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Song options' }));
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(factories.video).toHaveBeenCalledTimes(1);

    // Open again and close via Escape -> focus returns to Song options (More).
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Sections' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Sections' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Song options' }));
    expect(factories.video).toHaveBeenCalledTimes(1);
  });

  it('opens docked from All settings in fullscreen, keeps icons undimmed, restores focus to All settings, and keeps the same player node', async () => {
    const { split, splitPlayer } = await setup({ withSplit: true, finding: makeTools(makeFound()) });
    const main = screen.getByRole('main');
    const slot = document.querySelector('.yt-video-slot');
    expect(split?.open).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    act(() => splitPlayer.emitPlaying(true));

    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));

    expect(screen.queryByRole('dialog', { name: 'All settings' })).toBeNull();
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(main.getAttribute('data-docked')).toBe('true');
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split?.open).toHaveBeenCalledTimes(1);

    // Fullscreen icons do not dim while Sections is open.
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    const strips = [...document.querySelectorAll('.fill-strip')];
    expect(strips.every((el) => el.getAttribute('data-dimmed') === null)).toBe(true);
    vi.useRealTimers();

    // Closing returns to fullscreen with focus on All settings.
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(main.getAttribute('data-fill')).toBe('true');
    expect(main.getAttribute('data-docked')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All settings' }));
    expect(document.querySelector('.yt-video-slot')).toBe(slot);
    expect(split?.open).toHaveBeenCalledTimes(1);
  });

  it('docks the sheet even without finding (normal video without STEM)', async () => {
    const { video } = await setup({ song: { sections: [ownSection] } });
    const main = screen.getByRole('main');

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));

    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    expect(dialog.getAttribute('data-docked')).toBe('true');
    expect(main.getAttribute('data-docked')).toBe('true');

    // Tapping an own section loops it and keeps the docked sheet open.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Loop My riff' }));
    expect(video.seek).toHaveBeenLastCalledWith(12);
    expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();
  });

  it('closes Sections first when another sheet opens', async () => {
    await setup({ withSplit: true, finding: makeTools(makeFound()) });
    const main = screen.getByRole('main');

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    expect(main.getAttribute('data-docked')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: /^Speed/ }));
    expect(screen.queryByRole('dialog', { name: 'Sections' })).toBeNull();
    expect(main.getAttribute('data-docked')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Speed' })).toBeTruthy();
  });

  it('loops a part when its mark over the line is pressed, and keeps it looping when pressed again', async () => {
    const found = makeFound({
      shift: 1.5,
      list: [
        { id: 'p1', start: 0, kind: 'intro' },
        { id: 'p2', start: 15.2, kind: 'verse' },
        { id: 'p3', start: 35.5, kind: 'chorus' },
      ],
    });
    const { video, library } = await setup({ finding: makeTools(found) });
    const seeks = vi.spyOn(video, 'seek');
    const mark = await screen.findByRole('button', { name: 'Loop Verse, 0:16 to 0:37' });
    fireEvent.click(mark);
    expect(library.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ loop: { kind: 'time', startSec: 16.7, endSec: 37 } }),
    );
    expect(seeks).toHaveBeenLastCalledWith(16.7);
    expect(mark.getAttribute('aria-pressed')).toBe('true');
    const saved = vi.mocked(library.update).mock.calls.length;
    fireEvent.click(mark);
    // Tapping the already-looping section again keeps it looping without re-saving.
    expect(mark.getAttribute('aria-pressed')).toBe('true');
    expect(vi.mocked(library.update).mock.calls.length).toBe(saved);
  });

  it('loops two found parts one after another, applies shift, clamps negative start to 0:00, and leaves sheet open', async () => {
    const found = makeFound({
      shift: -5,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 20.14, kind: 'verse' },
        { id: 's3', start: 48.26, kind: 'chorus' },
      ],
      duration: 120,
    });
    const { video, library } = await setup({ finding: makeTools(found) });
    let now = 10_000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
      fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
      const dialog = screen.getByRole('dialog', { name: 'Sections' });

      // First part: start 0 + (-5) = -5 -> clamped to 0.0, end 20.14 + (-5) = 15.14 -> rounded to 15.1.
      fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Intro' }));
      expect(video.seek).toHaveBeenLastCalledWith(0);
      expect(library.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ loop: { kind: 'time', startSec: 0, endSec: 15.1 } }),
      );
      expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();

      // Wait out the 300 ms bounce guard as a real user would.
      // Second tap on Verse extends the loop across Intro through Verse: 0.0 to 43.3.
      now += 400;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Verse' }));
      expect(library.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ loop: { kind: 'time', startSec: 0, endSec: 43.3 } }),
      );
      expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();

      // Third tap on another part (Chorus) starts again, then wait and tap Verse alone -> 15.1 to 43.3.
      // Wait: tapping Intro (or Chorus) after a run starts again; here let's test starting again on Verse directly after a run ending on Chorus.
      now += 400;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Intro' }));
      now += 400;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Chorus' }));
      now += 400;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Verse' }));
      expect(video.seek).toHaveBeenLastCalledWith(15.1);
      expect(library.update).toHaveBeenLastCalledWith(
        expect.objectContaining({ loop: { kind: 'time', startSec: 15.1, endSec: 43.3 } }),
      );
      expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('lets a corrected start be heard while another part loops', async () => {
    const found = makeFound({
      shift: 0,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 20, kind: 'verse' },
        { id: 's3', start: 48, kind: 'chorus' },
      ],
      beats: [],
      duration: 120,
    });
    const { video } = await setup({ finding: makeTools(found) });
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    const loop = () => screen.getByRole('checkbox', { name: 'Loop' });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Verse' }));
    expect(loop()).toHaveProperty('checked', true);

    // The 2 s before a part's own start lie outside its loop.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Verse' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ 1 s' }));
    expect(video.seek).toHaveBeenLastCalledWith(19);
    expect(loop()).toHaveProperty('checked', false);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Loop Verse' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Chorus' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '+ 1 s' }));
    expect(loop()).toHaveProperty('checked', false);
    expect(video.seek).toHaveBeenLastCalledWith(47);
    video.t = 50;
    await act(() => new Promise<void>((done) => setTimeout(done, 40)));
    expect(video.seek).toHaveBeenLastCalledWith(47);
  });

  it('converts time() with shift, seeks and plays on onHear with 0:00 clamp, and updates strip letters while playing', async () => {
    const found = makeFound({
      shift: -10,
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 11, kind: 'verse' },
        { id: 's3', start: 40, kind: 'chorus' },
      ],
      beats: [],
      duration: 120,
    });
    const tools = makeTools(found);
    const { video } = await setup({ finding: tools });

    // Advance video time -> strip highlights active part.
    video.t = 5; // video 5 is inside verse (1..30 in video time)
    await act(() => new Promise<void>((r) => setTimeout(r, 40)));
    let parts = [...document.querySelectorAll('.section-strip-part')];
    expect(parts.map((el) => el.getAttribute('data-playing'))).toEqual([null, 'true', null]);

    video.t = 35; // video 35 is inside chorus (30..110 in video time)
    await act(() => new Promise<void>((r) => setTimeout(r, 40)));
    parts = [...document.querySelectorAll('.section-strip-part')];
    expect(parts.map((el) => el.getAttribute('data-playing'))).toEqual([null, null, 'true']);

    // Open docked sheet and edit Verse (split start 11s -> video 1s).
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Verse' }));

    // Start it here shows video time (35s -> 0:35) computed via time() = 35 - (-10) = 45 split, + (-10) shift = 35 video.
    // Stepping -1 s moves Verse from 11s to 10s, onHear(8) -> 8 + (-10) = -2 -> clamped to 0, plays video!
    video.play.mockClear();
    video.seek.mockClear();
    fireEvent.click(within(dialog).getByRole('button', { name: '− 1 s' }));
    expect(video.seek).toHaveBeenLastCalledWith(0);
    expect(video.play).toHaveBeenCalledTimes(1);
  });

  it('keeps keyboard transport working outside docked sheet but ignores keys inside sheet inputs', async () => {
    const { video } = await setup({ finding: makeTools(makeFound()) });

    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    const dialog = screen.getByRole('dialog', { name: 'Sections' });

    // Outside sheet: Space toggles playback.
    fireEvent.keyDown(window, { key: ' ' });
    expect(video.play).toHaveBeenCalledTimes(1);

    // Inside sheet field (Own name): Space does NOT stop or start the video.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit Verse' }));
    const ownInput = within(dialog).getByRole('textbox', { name: 'Own name' });
    video.play.mockClear();
    video.pause.mockClear();
    fireEvent.keyDown(ownInput, { key: ' ' });
    expect(video.play).not.toHaveBeenCalled();
    expect(video.pause).not.toHaveBeenCalled();

    // Escape inside Own name closes only the part editor, not the docked sheet.
    fireEvent.keyDown(ownInput, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Sections' })).toBeTruthy();
    expect(within(dialog).queryByRole('textbox', { name: 'Own name' })).toBeNull();
  });

  it('passes finding from StemSongScreen down to YoutubePlayerScreen', async () => {
    const readySong = stemSong({
      id: 'stem-1',
      status: 'ready',
      sections: {
        state: 'ready',
        run: 'run-1',
        list: [
          { id: 's1', start: 0, kind: 'intro' },
          { id: 's2', start: 30, kind: 'verse' },
        ],
        drums: { changes: [], fills: [] },
        mine: null,
      },
    });
    const api = fakeStemApi(readySong);
    const stem = fakeStem({ api });
    const f = fakeFactories();
    f.factories.split = vi.fn(() => new FakeSplitPlayer());
    const song = songRow('y', {
      title: 'Ophelia',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      stem: { id: 'stem-1', drums: false, ready: true },
      found: makeFound({ list: readySong.sections!.list }),
    });
    const library: StemLibrary = {
      ...fakeLibrary(song),
      fill: vi.fn(async () => undefined),
      setStem: vi.fn(async () => undefined),
      setFound: vi.fn(async () => undefined),
    };

    render(
      <StemSongScreen
        song={song}
        library={library}
        stem={stem}
        players={f.factories}
        engine={new FakeEngine()}
        exercises={[]}
        onBack={vi.fn()}
        onOpenExercise={vi.fn()}
        pollMs={10}
      />,
    );

    await waitFor(() => expect(screen.getByRole('button', { name: 'Song options' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    const btn = screen.getByRole('button', { name: 'Sections' });
    expect(describedText(btn)).toBe('STEM found 2 parts · not checked yet');
  });

  it('defines docked layout CSS for upright, short upright (< 640 px), sideways, and fullscreen with 200x200 minimum', () => {
    expect(songPlayerCss).toMatch(/\.song-screen\[data-docked='true'\]/);
    expect(songPlayerCss).not.toMatch(/data-fill/);
    expect(songPlayerCss).toMatch(/@media\s*\(orientation:\s*portrait\)\s*and\s*\(max-height:\s*639px\)/);
    expect(songPlayerCss).toMatch(/\.loop-track\s*\{[^}]*display:\s*none/s);
    expect(songPlayerCss).toMatch(/min-width:\s*200px/);
    expect(songPlayerCss).toMatch(/min-height:\s*200px/);
    expect(songPlayerCss).toMatch(/300px/);
    expect(fillScreenCss).toMatch(/\[data-fill='true'\]\[data-docked='true'\]/);
    expect(fillScreenCss).toMatch(/'stage sheet'/);
    expect(fillScreenCss).toMatch(/300px/);
    expect(fillScreenCss).toMatch(/min-width:\s*200px/);
    expect(fillScreenCss).toMatch(/min-height:\s*200px/);
  });

  it('draws chapter notches on the thin line (including in fullscreen) and closes mark popover when a sheet opens', async () => {
    const found = makeFound({
      list: [
        { id: 's1', start: 0, kind: 'intro' },
        { id: 's2', start: 40, kind: 'verse' },
        { id: 's3', start: 100, kind: 'chorus' },
      ],
      duration: 240,
    });
    const { video } = await setup({ withSplit: true, finding: makeTools(found) });

    // Notches appear for every section start except the first.
    const notches = [...document.querySelectorAll('.loop-line-notch')] as HTMLElement[];
    expect(notches).toHaveLength(2);

    // Open mark popover via ArrowDown; Space outside popover buttons keeps toggling Play, while opening a sheet closes the popover.
    const firstMark = screen.getByRole('button', { name: 'Loop Intro, 0:00 to 0:40' });
    firstMark.focus();
    fireEvent.keyDown(firstMark, { key: 'ArrowDown' });
    expect(screen.getByRole('dialog', { name: 'Intro' })).toBeTruthy();

    // Opening Song options closes the popover.
    fireEvent.click(screen.getByRole('button', { name: 'Song options' }));
    expect(screen.queryByRole('dialog', { name: 'Intro' })).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Song options' })).getByRole('button', { name: 'Done' }));

    // Enter fullscreen: chapter marks stay hidden via CSS, the line has a gap at each start instead of notches.
    fireEvent.click(screen.getByRole('button', { name: 'Fill screen' }));
    expect(document.querySelectorAll('.loop-line-notch')).toHaveLength(0);
    expect(document.querySelector('.loop-segments')?.getAttribute('style')).toMatch(/transparent calc\(16\./);
    expect(video).toBeTruthy();
  });
});
