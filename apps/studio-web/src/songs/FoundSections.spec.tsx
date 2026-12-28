import { useRef, useState } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import {
  applyChange,
  invert,
  shownList,
  type FoundSection,
  type FoundSections,
  type LoopRange,
  type Section,
  type SectionChange,
  type Song,
} from '@tempodojo/core-songlab';
import type { FoundTools } from '../stem/useFoundSections';
import { SectionsSheet, type FoundFinding, type SectionsSheetProps } from './SectionsSheet';
import { songRow } from './test-utils';

/** Builds 4/4 beats at 0.5 s per beat (2 s per bar). */
function regularBeats(bars: number, barSec = 2): [number, 0 | 1][] {
  const beatSec = barSec / 4;
  const beats: [number, 0 | 1][] = [];
  for (let bar = 0; bar < bars; bar++) {
    for (let b = 0; b < 4; b++) {
      beats.push([bar * barSec + b * beatSec, b === 0 ? 1 : 0]);
    }
  }
  return beats;
}

function makeFound(patch: Partial<FoundSections> = {}): FoundSections {
  return {
    state: 'ready',
    run: 'run-1',
    list: [
      { id: 's1', start: 0, kind: 'intro' },
      { id: 's2', start: 28, kind: 'verse' },
      { id: 's3', start: 48, kind: 'chorus' },
      { id: 's4', start: 68, kind: 'verse' },
      { id: 's5', start: 86, kind: 'chorus' },
    ],
    drums: {
      changes: [63],
      fills: [
        [44, 48],
        [66, 68],
      ],
    },
    mine: null,
    shift: 0,
    duration: 120,
    beats: regularBeats(60, 2),
    unsent: [],
    undo: [],
    ...patch,
  };
}

const ownSection: Section = {
  id: 'own-1',
  name: 'My hard part',
  range: { kind: 'time', startSec: 100, endSec: 112 },
  bestCleanPercent: 75,
  exerciseId: null,
  fromFile: false,
};

interface HarnessOpts {
  initialFound: FoundSections | null;
  now?: () => number;
  song?: Song;
  currentRange?: LoopRange | null;
  looping?: boolean;
  docked?: boolean;
  open?: boolean;
}

function renderWithStandIn(opts: HarnessOpts) {
  let seq = 1;
  const spies = {
    change: vi.fn(),
    undo: vi.fn(),
    right: vi.fn(),
    look: vi.fn(),
    onHear: vi.fn(),
    onLoopFound: vi.fn(),
    onLoopOwn: vi.fn(),
    onChangeOwn: vi.fn(),
    onClose: vi.fn(),
    confirm: vi.fn(() => true),
  };
  let latestFound: FoundSections | null = opts.initialFound;

  function Harness({
    open = opts.open ?? true,
    currentRange = opts.currentRange ?? null,
    looping = opts.looping ?? true,
    docked = opts.docked ?? true,
  }: Partial<Pick<SectionsSheetProps, 'open' | 'currentRange' | 'looping' | 'docked'>>) {
    const [found, setFound] = useState<FoundSections | null>(opts.initialFound);
    const foundRef = useRef<FoundSections | null>(opts.initialFound);
    const [sections, setSections] = useState<Section[]>(opts.song?.sections ?? [ownSection]);

    const updateFound = (fn: (cur: FoundSections) => FoundSections) => {
      if (!foundRef.current) return;
      const next = fn(foundRef.current);
      foundRef.current = next;
      latestFound = next;
      setFound(next);
    };

    const tools: FoundTools = {
      found,
      change(step) {
        spies.change(step);
        updateFound((cur) => {
          const ch: SectionChange = {
            id: `c-${seq++}`,
            at: 1000 + seq,
            base: cur.run ?? 'run-1',
            ...step,
          };
          const list = applyChange(shownList(cur), ch);
          return {
            ...cur,
            mine: { base: cur.run ?? 'run-1', list, checked: false, changedAt: ch.at },
            unsent: [...cur.unsent, ch],
            undo: [...cur.undo, ch].slice(-20),
          };
        });
      },
      undo() {
        spies.undo();
        updateFound((cur) => {
          const last = cur.undo[cur.undo.length - 1];
          if (!last) return cur;
          const inv = invert(last, { id: `u-${seq++}`, at: 2000 + seq });
          const list = applyChange(shownList(cur), inv);
          return {
            ...cur,
            mine: { base: cur.run ?? 'run-1', list, checked: false, changedAt: inv.at },
            unsent: [...cur.unsent, inv],
            undo: cur.undo.slice(0, -1),
          };
        });
      },
      right() {
        spies.right();
        updateFound((cur) => {
          const ch: SectionChange = {
            id: `r-${seq++}`,
            at: 3000 + seq,
            base: cur.run ?? 'run-1',
            op: 'right',
            before: [],
            after: [],
          };
          return {
            ...cur,
            mine: { base: cur.run ?? 'run-1', list: shownList(cur), checked: true, changedAt: ch.at },
            unsent: [...cur.unsent, ch],
          };
        });
      },
      look: spies.look,
    };

    const finding: FoundFinding = {
      tools,
      time: opts.now ?? (() => 52),
      onHear: spies.onHear,
      onLoop: spies.onLoopFound,
    };

    const song: Song = {
      ...(opts.song ?? songRow('yt-1', { kind: 'youtube', youtubeId: 'abc12345678', fileId: null, fileName: null })),
      sections,
    };

    return (
      <SectionsSheet
        open={open}
        docked={docked}
        song={song}
        currentRange={currentRange}
        looping={looping}
        exercises={[]}
        onChange={(next) => {
          spies.onChangeOwn(next);
          setSections(next);
        }}
        onLoop={spies.onLoopOwn}
        onOpenExercise={vi.fn()}
        onClose={spies.onClose}
        confirm={spies.confirm}
        makeId={() => `new-${seq++}`}
        finding={finding}
      />
    );
  }

  const view = render(<Harness />);
  const requireFound = (): FoundSections => {
    if (!latestFound) throw new Error('expected found sections');
    return latestFound;
  };
  return {
    ...view,
    spies,
    getFound: requireFound,
    rerenderHarness: (props: Partial<Pick<SectionsSheetProps, 'open' | 'currentRange' | 'looping' | 'docked'>>) =>
      view.rerender(<Harness {...props} />),
  };
}

function rowOf(name: string): HTMLLIElement {
  const row = screen.getByRole('button', { name: `Loop ${name}` }).closest('li');
  if (!row) throw new Error(`missing row for ${name}`);
  return row;
}

describe('SectionsSheet with FoundSections', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('leaves Guitar Pro / non-finding sheets unchanged when finding is omitted', () => {
    render(
      <SectionsSheet
        open
        song={songRow('gp-1', { sections: [ownSection] })}
        currentRange={null}
        exercises={[]}
        onChange={vi.fn()}
        onLoop={vi.fn()}
        onOpenExercise={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByText('Your sections')).toBeNull();
    expect(screen.queryByText(/STEM keeps your corrections/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Loop My hard part' })).toBeTruthy();
  });

  it('handles null, waiting, none, and ready states', () => {
    const nullView = renderWithStandIn({ initialFound: null });
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByText(/STEM hasn't looked/)).toBeNull();
    expect(screen.queryByText(/STEM couldn't find/)).toBeNull();
    expect(screen.queryByText(/STEM keeps your corrections/)).toBeNull();
    nullView.unmount();

    const waitView = renderWithStandIn({
      initialFound: makeFound({ state: 'waiting', run: null, list: [] }),
    });
    expect(
      screen.getByText("STEM hasn't looked for the sections yet. It does that when the PC is free."),
    ).toBeTruthy();
    expect(waitView.spies.look).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'This song is right' })).toBeNull();
    expect(screen.getByText('Your sections')).toBeTruthy();
    waitView.unmount();

    const noneView = renderWithStandIn({
      initialFound: makeFound({ state: 'none', run: null, list: [] }),
    });
    expect(screen.getByText("STEM couldn't find sections in this song.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(screen.getByText('Your sections')).toBeTruthy();
    noneView.unmount();

    renderWithStandIn({ initialFound: makeFound() });
    const undoBtn = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(screen.getByText('Heard the whole song, and every start and name is right?')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This song is right' })).toBeTruthy();
    expect(screen.getByText('Your sections')).toBeTruthy();
    expect(
      screen.getByText('STEM keeps your corrections to find out which of its models works best.'),
    ).toBeTruthy();
  });

  it('shows video times with shift, drum changes, fills at the end, looping, and Save loop suggestion', () => {
    const found = makeFound({ shift: 2 });
    const { spies } = renderWithStandIn({
      initialFound: found,
      // Chorus 1 is 48..68 in split -> 50..70 in video (within 0.06 s tolerance)
      currentRange: { kind: 'time', startSec: 50.04, endSec: 69.96 },
      looping: true,
    });

    const verse1Row = rowOf('Verse 1');
    expect(within(verse1Row).getByText('0:30\u20130:50')).toBeTruthy();
    expect(within(verse1Row).getByText('Found by STEM')).toBeTruthy();
    expect(within(verse1Row).getByText('Fill at the end')).toBeTruthy();

    const chorus1Row = rowOf('Chorus 1');
    expect(within(chorus1Row).getByText('0:50\u20131:10')).toBeTruthy();
    expect(within(chorus1Row).getByText('Drums change at 1:05')).toBeTruthy();
    expect(within(chorus1Row).getByText('Fill at the end')).toBeTruthy();
    expect(within(chorus1Row).getByText('Looping')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Loop Chorus 1' }).getAttribute('aria-current')).toBe('true');

    const chorus2Row = rowOf('Chorus 2');
    expect(within(chorus2Row).queryByText('Fill at the end')).toBeNull();

    // Save loop suggests the looping found part's name
    expect((screen.getByRole('textbox', { name: 'Section name' }) as HTMLInputElement).value).toBe('Chorus 1');

    // Tapping a found part reports split times to finding.onLoop and leaves the sheet open
    fireEvent.click(screen.getByRole('button', { name: 'Loop Verse 2' }));
    expect(spies.onLoopFound).toHaveBeenCalledWith(68, 86);
    expect(spies.onLoopOwn).not.toHaveBeenCalled();
    expect(spies.onClose).not.toHaveBeenCalled();

    // Tapping an own section reports to SectionsSheet.onLoop and does not call onClose
    fireEvent.click(screen.getByRole('button', { name: 'Loop My hard part' }));
    expect(spies.onLoopOwn).toHaveBeenCalledWith(ownSection);
    expect(spies.onClose).not.toHaveBeenCalled();
  });

  it('clamps negative shifted video starts to 0:00 when matching and displaying', () => {
    renderWithStandIn({
      initialFound: makeFound({ shift: -5 }),
      currentRange: { kind: 'time', startSec: 0, endSec: 23 },
      looping: true,
    });
    const introRow = rowOf('Intro');
    expect(within(introRow).getByText('0:00\u20130:23')).toBeTruthy();
    expect(within(introRow).getByText('Looping')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Section name' }) as HTMLInputElement).value).toBe('Intro');
  });

  it('batches presses on the four step buttons within 1.5 s into one change and calls onHear(start - 2)', () => {
    vi.useFakeTimers();
    const { spies, getFound } = renderWithStandIn({ initialFound: makeFound() });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    expect(screen.getByText('Start 0:48')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '+ beat' }));
    expect(spies.onHear).toHaveBeenLastCalledWith(46.5);
    expect(spies.change).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    fireEvent.click(screen.getByRole('button', { name: '+ bar' }));
    expect(spies.onHear).toHaveBeenLastCalledWith(48);
    expect(spies.change).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(spies.change).toHaveBeenCalledTimes(1);
    expect(spies.change).toHaveBeenCalledWith({
      op: 'move',
      before: [{ id: 's3', start: 48, kind: 'chorus' }],
      after: [{ id: 's3', start: 50, kind: 'chorus' }],
    });
    expect(shownList(getFound()).find((s) => s.id === 's3')?.start).toBe(50);

    // Changed by you appears on the edited part only
    const chorus1Row = rowOf('Chorus 1');
    expect(within(chorus1Row).getByText('Changed by you')).toBeTruthy();
    const verse1Row = rowOf('Verse 1');
    expect(within(verse1Row).getByText('Found by STEM')).toBeTruthy();

    // Stepping back to original within 1.5 s commits nothing
    fireEvent.click(screen.getByRole('button', { name: '\u2212 beat' }));
    fireEvent.click(screen.getByRole('button', { name: '+ beat' }));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(spies.change).toHaveBeenCalledTimes(1);
    expect(spies.onChangeOwn).not.toHaveBeenCalled();
  });

  it('clamps onHear at 0 when moving near the start and uses 1 s / 0.1 s without beats', () => {
    vi.useFakeTimers();
    const { spies, getFound } = renderWithStandIn({
      initialFound: makeFound({
        beats: [],
        list: [
          { id: 's1', start: 0, kind: 'intro' },
          { id: 's2', start: 1.5, kind: 'verse' },
        ],
        duration: 60,
      }),
      now: () => 12.345,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Verse' }));
    expect(screen.getByRole('button', { name: '\u2212 1 s' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '\u2212 0.1 s' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ 0.1 s' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '+ 1 s' })).toBeTruthy();

    // − 1 s would put start at 0.5 (< 1 s after s1 at 0) so it is disabled
    expect((screen.getByRole('button', { name: '\u2212 1 s' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '\u2212 0.1 s' }));
    expect(spies.onHear).toHaveBeenLastCalledWith(0);

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(shownList(getFound())[1].start).toBe(1.4);

    // Split here without beats uses raw time()
    fireEvent.click(screen.getByRole('button', { name: 'Split here 0:12' }));
    expect(shownList(getFound())).toHaveLength(3);
    expect(shownList(getFound())[2].start).toBe(12.345);
  });

  it('uses raw rounded time for Start it here and nearestBar inside edited part only for Split here', () => {
    let nowSec = 52.346; // nearest bar is 52 (bars every 2 s), raw rounded is 52.35
    const { spies, getFound } = renderWithStandIn({
      initialFound: makeFound({ shift: 1 }),
      now: () => nowSec,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    // Video times = split + 1: 52.35 + 1 = 53.35 -> 0:53; 52 + 1 = 53 -> 0:53
    fireEvent.click(screen.getByRole('button', { name: 'Start it here 0:53' }));
    expect(spies.change).toHaveBeenLastCalledWith({
      op: 'move',
      before: [{ id: 's3', start: 48, kind: 'chorus' }],
      after: [{ id: 's3', start: 52.35, kind: 'chorus' }],
    });
    expect(spies.onHear).toHaveBeenLastCalledWith(50.35);

    // Move playhead outside Chorus 1 (into Verse 1 at 35 s -> nearest bar 34, video 0:35)
    nowSec = 35;
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    const splitOut = screen.getByRole('button', { name: 'Split here 0:35' }) as HTMLButtonElement;
    expect(splitOut.disabled).toBe(true);

    // Move playhead inside Chorus 1 (at 58.6 s -> nearest bar 58, video 0:59)
    nowSec = 58.6;
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    const splitIn = screen.getByRole('button', { name: 'Split here 0:59' }) as HTMLButtonElement;
    expect(splitIn.disabled).toBe(false);
    fireEvent.click(splitIn);
    expect(shownList(getFound()).map((s) => s.start)).toEqual([0, 28, 52.35, 58, 68, 86]);
  });

  it('polls time while Edit is open, flushes pending steps on other actions/close, and reverts pending step on Undo', () => {
    vi.useFakeTimers();
    let nowSec = 52;
    const { spies, getFound } = renderWithStandIn({
      initialFound: makeFound(),
      now: () => nowSec,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    expect(screen.getByRole('button', { name: 'Start it here 0:52' })).toBeTruthy();

    // Live polling updates the displayed time on Start it here / Split here
    nowSec = 56;
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByRole('button', { name: 'Start it here 0:56' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Split here 0:56' })).toBeTruthy();

    // Pending step reverted cleanly when Undo is pressed before 1.5 s
    fireEvent.click(screen.getByRole('button', { name: '+ bar' }));
    expect(screen.getByText('Start 0:50')).toBeTruthy();
    const undoBtn = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    fireEvent.click(undoBtn);
    expect(screen.getByText('Start 0:48')).toBeTruthy();
    expect(spies.change).not.toHaveBeenCalled();

    // Pending step flushed before a rename within 1.5 s so both changes are kept
    fireEvent.click(screen.getByRole('button', { name: '+ bar' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Bridge' }));
    expect(spies.change).toHaveBeenCalledTimes(2);
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 50,
      kind: 'bridge',
    });

    // Pending step flushed on Escape closing the sheet
    fireEvent.click(screen.getByRole('button', { name: '+ beat' }));
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Sections' }), { key: 'Escape' });
    expect(spies.onClose).toHaveBeenCalledTimes(1);
    expect(spies.change).toHaveBeenCalledTimes(3);
    expect(shownList(getFound()).find((s) => s.id === 's3')?.start).toBe(50.5);
  });

  it('rejects own names over 80 UTF-8 bytes and saves a looping found part with its suggested name', () => {
    const { spies, getFound } = renderWithStandIn({
      initialFound: makeFound(),
      currentRange: { kind: 'time', startSec: 48, endSec: 68 },
      looping: true,
    });

    // Reject > 80 UTF-8 bytes (21 4-byte emoji = 84 bytes)
    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    const ownInput = screen.getByRole('textbox', { name: 'Own name' }) as HTMLInputElement;
    fireEvent.change(ownInput, { target: { value: '🥁'.repeat(21) } });
    fireEvent.blur(ownInput);
    expect(spies.change).not.toHaveBeenCalled();
    expect(ownInput.value).toBe('');

    // Save loop uses suggested name "Chorus 1" without changing found
    fireEvent.click(screen.getByRole('button', { name: 'Save loop' }));
    expect(spies.onChangeOwn).toHaveBeenCalledWith([
      ownSection,
      {
        id: 'new-1',
        name: 'Chorus 1',
        range: { kind: 'time', startSec: 48, endSec: 68 },
        bestCleanPercent: null,
        exerciseId: null,
        fromFile: false,
      },
    ]);
    expect(getFound().mine).toBeNull();
  });

  it('handles first part, last part, single part, and 60-part limit', () => {
    // First and last part rules
    const { spies, getFound, unmount } = renderWithStandIn({ initialFound: makeFound(), now: () => 10 });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Intro' }));
    expect((screen.getByRole('button', { name: '\u2212 bar' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '\u2212 beat' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '+ beat' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '+ bar' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /^Start it here/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Merge with next' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false);

    // Delete first part -> second part moves to 0
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(shownList(getFound())[0]).toEqual({ id: 's2', start: 0, kind: 'verse' });
    expect(spies.confirm).not.toHaveBeenCalled();

    // Last part: Merge with next disabled, Delete enabled
    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 2' }));
    expect((screen.getByRole('button', { name: 'Merge with next' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false);

    // Merge on second-to-last part
    fireEvent.click(screen.getByRole('button', { name: 'Edit Verse 2' }));
    fireEvent.click(screen.getByRole('button', { name: 'Merge with next' }));
    expect(shownList(getFound()).map((s) => s.id)).toEqual(['s2', 's3', 's4']);
    unmount();

    // One part only
    const single = renderWithStandIn({
      initialFound: makeFound({
        list: [{ id: 's1', start: 0, kind: 'verse' }],
        duration: 60,
      }),
      now: () => 20,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Verse' }));
    expect((screen.getByRole('button', { name: '\u2212 bar' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '+ bar' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /^Start it here/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Merge with next' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /^Split here/ }) as HTMLButtonElement).disabled).toBe(false);
    single.unmount();

    // 60 parts: Split here is disabled
    const sixty: FoundSection[] = Array.from({ length: 60 }, (_, i) => ({
      id: `p${i + 1}`,
      start: i * 4,
      kind: 'verse',
    }));
    renderWithStandIn({
      initialFound: makeFound({
        list: sixty,
        duration: 240,
        beats: regularBeats(120, 2),
      }),
      now: () => 2,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Verse 1' }));
    expect((screen.getByRole('button', { name: /^Split here/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('renames via radio buttons and Own name, handles Escape, and supports Undo', () => {
    const { spies, getFound } = renderWithStandIn({ initialFound: makeFound() });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    const group = screen.getByRole('radiogroup', { name: 'Name' });
    const radios = within(group).getAllByRole('radio');
    expect(radios).toHaveLength(9);
    expect((within(group).getByRole('radio', { name: 'Chorus' }) as HTMLInputElement).checked).toBe(true);

    // Choose Bridge
    fireEvent.click(within(group).getByRole('radio', { name: 'Bridge' }));
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 48,
      kind: 'bridge',
    });

    // Type an Own name and press Enter: keeps kind beside name
    const ownInput = screen.getByRole('textbox', { name: 'Own name' }) as HTMLInputElement;
    fireEvent.change(ownInput, { target: { value: 'Drum solo' } });
    fireEvent.keyDown(ownInput, { key: 'Enter' });
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 48,
      kind: 'bridge',
      name: 'Drum solo',
    });
    expect(screen.getByRole('button', { name: 'Loop Drum solo' })).toBeTruthy();

    // Escape in Own name reverts draft and closes Edit without closing the sheet
    fireEvent.change(ownInput, { target: { value: 'Unsaved' } });
    fireEvent.keyDown(ownInput, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Own name' })).toBeNull();
    expect(spies.onClose).not.toHaveBeenCalled();
    expect(shownList(getFound()).find((s) => s.id === 's3')?.name).toBe('Drum solo');

    // Clicking a radio clears Own name
    fireEvent.click(screen.getByRole('button', { name: 'Edit Drum solo' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Solo' }));
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 48,
      kind: 'solo',
    });

    // Undo steps back through the changes
    const undoBtn = screen.getByRole('button', { name: 'Undo' }) as HTMLButtonElement;
    expect(undoBtn.disabled).toBe(false);
    fireEvent.click(undoBtn);
    expect(shownList(getFound()).find((s) => s.id === 's3')?.name).toBe('Drum solo');
    fireEvent.click(undoBtn);
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 48,
      kind: 'bridge',
    });
    fireEvent.click(undoBtn);
    expect(shownList(getFound()).find((s) => s.id === 's3')).toEqual({
      id: 's3',
      start: 48,
      kind: 'chorus',
    });
    expect(undoBtn.disabled).toBe(true);
    expect(spies.onChangeOwn).not.toHaveBeenCalled();
  });

  it('updates This song is right across initial, checked, and changed-since states, leaving own sections untouched', () => {
    const { spies, getFound } = renderWithStandIn({ initialFound: makeFound() });

    expect(screen.getByText('Heard the whole song, and every start and name is right?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'This song is right' }));
    expect(spies.right).toHaveBeenCalledTimes(1);
    expect(getFound().mine?.checked).toBe(true);
    expect(screen.getByText('Checked. Thank you.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'This song is right' })).toBeNull();

    // Later change moves it to the changed-since message
    fireEvent.click(screen.getByRole('button', { name: 'Edit Chorus 1' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Outro' }));
    expect(getFound().mine?.checked).toBe(false);
    expect(
      screen.getByText("You changed something since. Press again when it's right."),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'This song is right' })).toBeTruthy();

    // Pressing again returns to Checked. Thank you.
    fireEvent.click(screen.getByRole('button', { name: 'This song is right' }));
    expect(screen.getByText('Checked. Thank you.')).toBeTruthy();

    // Own sections were never touched by any found-section action
    expect(spies.onChangeOwn).not.toHaveBeenCalled();

    // Editing an own section still works without touching found
    fireEvent.click(screen.getByRole('button', { name: 'Edit My hard part' }));
    const nameInput = screen.getByRole('textbox', { name: 'Name' });
    fireEvent.change(nameInput, { target: { value: 'Hard fill' } });
    fireEvent.keyDown(nameInput, { key: 'Enter' });
    expect(spies.onChangeOwn).toHaveBeenCalledWith([{ ...ownSection, name: 'Hard fill' }]);
    expect(spies.change).toHaveBeenCalledTimes(1);
  });
});
