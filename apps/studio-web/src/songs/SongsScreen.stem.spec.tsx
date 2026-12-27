import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Song } from '@tempodojo/core-songlab';
import type { Splits, SplitView } from '../stem/useSplits';
import { SongsScreen } from './SongsScreen';
import { fakeFactories, memorySongRepos, songRow } from './test-utils';
import type { SongRepos } from './types';
import { useSongs } from './useSongs';

function fakeSplits(
  viewFn: (song: Song) => SplitView,
  overrides: Partial<Pick<Splits, 'ask' | 'forget'>> = {},
): Splits & { ask: ReturnType<typeof vi.fn<Splits['ask']>>; forget: ReturnType<typeof vi.fn<Splits['forget']>> } {
  const ask = overrides.ask
    ? vi.fn<Splits['ask']>(overrides.ask)
    : vi.fn<Splits['ask']>(async () => undefined);
  const forget = overrides.forget
    ? vi.fn<Splits['forget']>(overrides.forget)
    : vi.fn<Splits['forget']>(async () => undefined);
  return {
    view: vi.fn(viewFn),
    ask,
    forget,
  };
}

function Harness({
  repos,
  probe,
  onOpen,
  confirm,
  splits,
}: {
  repos: SongRepos;
  probe: ReturnType<typeof fakeFactories>['factories']['probeScore'];
  onOpen: (s: Song) => void;
  confirm: (m: string) => boolean;
  splits?: Splits;
}) {
  const library = useSongs(repos, probe);
  return library.loaded ? (
    <SongsScreen library={library} onOpen={onOpen} confirm={confirm} splits={splits} />
  ) : null;
}

const rosanna = (patch: Partial<Song> = {}) =>
  songRow('r', {
    title: 'Rosanna',
    kind: 'youtube',
    fileId: null,
    fileName: null,
    youtubeId: 'dQw4w9WgXcQ',
    lastPercent: 100,
    ...patch,
  });

const setup = async (songs: Song[] = [], splits?: Splits) => {
  const seed = memorySongRepos(songs);
  const f = fakeFactories();
  const onOpen = vi.fn();
  const confirm = vi.fn(() => true);
  render(
    <Harness
      repos={seed.repos}
      probe={f.factories.probeScore}
      onOpen={onOpen}
      confirm={confirm}
      splits={splits}
    />,
  );
  await screen.findByRole('heading', { level: 1, name: 'Songs' });
  return { ...seed, ...f, onOpen, confirm };
};

const addRosannaThroughSheet = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Add YouTube link' }));
  const dialog = await screen.findByRole('dialog', { name: 'Add a YouTube video' });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Link' }), {
    target: { value: 'https://youtu.be/dQw4w9WgXcQ' },
  });
  fireEvent.change(within(dialog).getByRole('textbox', { name: 'Title' }), {
    target: { value: 'Rosanna' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add video' }));
};

describe('SongsScreen with splits', () => {
  const cases: {
    name: string;
    view: SplitView;
    hasDiv: boolean;
    status?: string;
    button?: { text: string; label: string };
    meta: string;
  }[] = [
    {
      name: 'none',
      view: { kind: 'none' },
      hasDiv: false,
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'offer without error',
      view: { kind: 'offer', error: null },
      hasDiv: true,
      status: '',
      button: { text: 'Take out the drums', label: 'Take out the drums of Rosanna' },
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'offer with error',
      view: { kind: 'offer', error: 'Could not reach STEM.' },
      hasDiv: true,
      status: 'Could not reach STEM.',
      button: { text: 'Take out the drums', label: 'Take out the drums of Rosanna' },
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'checking',
      view: { kind: 'checking' },
      hasDiv: true,
      status: 'Checking…',
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'waiting',
      view: { kind: 'waiting', forPc: false },
      hasDiv: true,
      status: 'Waiting',
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'waiting for PC',
      view: { kind: 'waiting', forPc: true },
      hasDiv: true,
      status: 'Waiting for the PC',
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'downloading',
      view: { kind: 'downloading' },
      hasDiv: true,
      status: 'Downloading',
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'splitting',
      view: { kind: 'splitting', percent: 42 },
      hasDiv: true,
      status: 'Splitting 42 %',
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'failed',
      view: { kind: 'failed', error: 'This video is private.' },
      hasDiv: true,
      status: 'Failed: This video is private.',
      button: { text: 'Try again', label: 'Try again to take out the drums of Rosanna' },
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'away',
      view: { kind: 'away' },
      hasDiv: true,
      status: "STEM can't be reached right now. Trying again.",
      meta: 'YouTube · Last 100 %',
    },
    {
      name: 'ready',
      view: { kind: 'ready' },
      hasDiv: false,
      meta: 'YouTube · Without drums · Last 100 %',
    },
  ];

  for (const c of cases) {
    it(`renders ${c.name} view and keeps the song openable`, async () => {
      const song = rosanna();
      const splits = fakeSplits(() => c.view);
      const { onOpen } = await setup([song], splits);

      const row = screen.getByRole('listitem');
      expect(row.querySelector('.song-meta')?.textContent).toBe(c.meta);

      const splitDiv = row.querySelector('.song-split');
      if (!c.hasDiv) {
        expect(splitDiv).toBeNull();
      } else {
        expect(splitDiv).not.toBeNull();
        const removeBtn = within(row).getByRole('button', { name: 'Remove Rosanna' });
        expect(removeBtn.compareDocumentPosition(splitDiv!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

        const status = within(splitDiv as HTMLElement).getByRole('status');
        expect(status.textContent).toBe(c.status);

        const buttons = within(splitDiv as HTMLElement).queryAllByRole('button');
        if (c.button) {
          expect(buttons).toHaveLength(1);
          expect(buttons[0].textContent).toBe(c.button.text);
          expect(buttons[0].getAttribute('aria-label')).toBe(c.button.label);
          fireEvent.click(buttons[0]);
          expect(splits.ask).toHaveBeenCalledWith(expect.objectContaining({ id: 'r' }));
        } else {
          expect(buttons).toHaveLength(0);
        }
      }

      fireEvent.click(within(row).getByRole('button', { name: /^Rosanna/ }));
      expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'r' }));
    });
  }

  it('calls ask in the background when adding a YouTube link with an active code and closes the sheet first', async () => {
    let finishAsk!: () => void;
    const askPromise = new Promise<void>((resolve) => {
      finishAsk = resolve;
    });
    let askSettled = false;
    const ask = vi.fn(async () => {
      await askPromise;
      askSettled = true;
    });
    const splits = fakeSplits(() => ({ kind: 'offer', error: null }), { ask });
    await setup([], splits);

    await addRosannaThroughSheet();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(splits.ask).toHaveBeenCalledTimes(1);
    expect(splits.ask).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Rosanna', kind: 'youtube', youtubeId: 'dQw4w9WgXcQ' }),
    );
    expect(askSettled).toBe(false);

    finishAsk();
    await askPromise;
  });

  it('does not call ask when adding a YouTube link whose split view is none', async () => {
    const splits = fakeSplits(() => ({ kind: 'none' }));
    await setup([], splits);

    await addRosannaThroughSheet();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(splits.ask).not.toHaveBeenCalled();
  });

  it('allows opening a newly added song while it waits', async () => {
    const splits = fakeSplits(() => ({ kind: 'waiting', forPc: false }), {
      ask: () => new Promise<void>(() => undefined),
    });
    const { onOpen } = await setup([], splits);

    await addRosannaThroughSheet();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const row = await screen.findByRole('listitem');
    expect(within(row).getByRole('status').textContent).toBe('Waiting');

    fireEvent.click(within(row).getByRole('button', { name: /^Rosanna/ }));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Rosanna', kind: 'youtube', youtubeId: 'dQw4w9WgXcQ' }),
    );
  });

  it('calls forget after confirming removal, after library remove finishes', async () => {
    const order: string[] = [];
    let finishRemove!: () => void;
    const removeGate = new Promise<void>((resolve) => {
      finishRemove = resolve;
    });
    const song = rosanna();
    const splits = fakeSplits(() => ({ kind: 'ready' }), {
      forget: async () => {
        order.push('forget');
      },
    });
    const { songs, confirm } = await setup([song], splits);
    const originalRemove = songs.remove.getMockImplementation();
    songs.remove.mockImplementation(async (id: string) => {
      order.push('remove-start');
      await removeGate;
      await originalRemove?.(id);
      order.push('remove-end');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove Rosanna' }));
    expect(confirm).toHaveBeenCalledWith('Remove Rosanna and its file from this device?');
    expect(order).toEqual(['remove-start']);
    expect(splits.forget).not.toHaveBeenCalled();

    finishRemove();
    await waitFor(() => expect(splits.forget).toHaveBeenCalledWith(expect.objectContaining({ id: 'r' })));
    expect(order).toEqual(['remove-start', 'remove-end', 'forget']);
  });

  it('does not call forget when removal is declined', async () => {
    const song = rosanna();
    const splits = fakeSplits(() => ({ kind: 'ready' }));
    const { confirm } = await setup([song], splits);
    confirm.mockReturnValue(false);

    fireEvent.click(screen.getByRole('button', { name: 'Remove Rosanna' }));
    expect(splits.forget).not.toHaveBeenCalled();
    expect(screen.getByText('Rosanna')).toBeTruthy();
  });
});
