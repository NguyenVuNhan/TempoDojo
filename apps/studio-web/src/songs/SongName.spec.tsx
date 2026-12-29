import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { KvRepository } from '@tempodojo/storage';
import { FakeEngine } from '../metronome/test-utils';
import { StemSongScreen } from '../stem/StemSongScreen';
import { fakeStem, fakeStemApi, stemSong } from '../stem/test-utils';
import { GpPlayerScreen } from './GpPlayerScreen';
import { PdfViewerScreen } from './PdfViewerScreen';
import { SongName } from './SongName';
import { fakeFactories, memorySongRepos, songRow, storedFile } from './test-utils';
import { useSongs } from './useSongs';
import { YoutubePlayerScreen } from './YoutubePlayerScreen';

const css = readFileSync(resolve(import.meta.dirname, 'song-player.css'), 'utf8');

class MemoryKv implements KvRepository {
  rows = new Map<string, unknown>();
  set = vi.fn(async (k: string, v: unknown) => void this.rows.set(k, v));
  async get<T = unknown>(k: string) {
    return this.rows.get(k) as T | undefined;
  }
}

describe('SongName', () => {
  it('opens the sheet with the current title selected and maxLength 200', () => {
    render(<SongName title="Rosanna" onRename={vi.fn()} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Rosanna' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    expect(screen.getByRole('dialog', { name: 'Rename song' })).toBeTruthy();

    const input = screen.getByLabelText('Name') as HTMLInputElement;
    expect(input.value).toBe('Rosanna');
    expect(input.maxLength).toBe(200);
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe('Rosanna'.length);
  });

  it('trims and saves on button click or Enter', () => {
    const onRename = vi.fn();
    const { rerender } = render(<SongName title="Rosanna" onRename={onRename} />);

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    const input = screen.getByLabelText('Name');
    fireEvent.change(input, { target: { value: '  Africa  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onRename).toHaveBeenCalledWith('Africa');
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<SongName title="Africa" onRename={onRename} />);
    fireEvent.click(screen.getByRole('button', { name: 'Rename Africa' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Hold the Line ' } });
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    expect(onRename).toHaveBeenLastCalledWith('Hold the Line');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('disables Save for empty or whitespace-only names', () => {
    const onRename = vi.fn();
    render(<SongName title="Rosanna" onRename={onRename} />);

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    const input = screen.getByLabelText('Name');
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

    fireEvent.change(input, { target: { value: '' } });
    expect(save.disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(onRename).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '   ' } });
    expect(save.disabled).toBe(true);
    fireEvent.submit(input.closest('form')!);
    expect(onRename).not.toHaveBeenCalled();
  });

  it('closes without saving on Cancel, Escape, or unchanged title', () => {
    const onRename = vi.fn();
    render(<SongName title="Rosanna" onRename={onRename} />);

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Something else' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Another' } });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Rosanna  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onRename).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders truncation class for long names with the pencil icon visible', () => {
    const longTitle = 'A very long song title that needs ellipsis truncation in the header';
    render(<SongName title={longTitle} onRename={vi.fn()} />);

    const button = screen.getByRole('button', { name: `Rename ${longTitle}` });
    const text = button.querySelector('.song-name-text');
    const pencil = button.querySelector('.song-name-pencil');

    expect(text?.textContent).toBe(longTitle);
    expect(pencil).toBeTruthy();
    expect(pencil?.getAttribute('aria-hidden')).toBe('true');

    expect(css).toMatch(/\.song-name-text\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/);
    expect(css).toMatch(/\.song-name-pencil\s*\{[^}]*flex:\s*none;/);
    expect(css).toMatch(/\.song-name-button::before\s*\{[^}]*height:\s*44px;/);
  });
});

describe('Song rename on every song page', () => {
  it('shows the rename button on YouTube, keeps the new name after speed change, and ignores Space while typing', async () => {
    const song = songRow('y', {
      title: 'Rosanna',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      lastPercent: 100,
    });
    const { repos, songs } = memorySongRepos([song]);
    const f = fakeFactories();
    const engine = new FakeEngine();

    function Harness() {
      const library = useSongs(repos, f.factories.probeScore);
      return library.loaded ? (
        <YoutubePlayerScreen
          song={library.songs[0]}
          library={library}
          players={f.factories}
          engine={engine}
          exercises={[]}
          onBack={vi.fn()}
          onOpenExercise={vi.fn()}
        />
      ) : null;
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' }).hasAttribute('disabled')).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'Rename Rosanna' }));
    const input = screen.getByLabelText('Name');
    fireEvent.keyDown(input, { key: ' ' });
    expect(f.video.play).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'New Groove' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('heading', { level: 1, name: 'New Groove' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Rename New Groove' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /100/ }));
    fireEvent.click(screen.getByRole('radio', { name: '75%' }));

    await waitFor(() => expect(songs.rows.get('y')).toMatchObject({ title: 'New Groove', lastPercent: 75 }));
  });

  it('shows the rename button on Guitar Pro and ignores Space while typing', async () => {
    const song = songRow('g', { title: 'Back in Black', kind: 'gp', fileId: 'f-g', fileName: 'bib.gp' });
    const { repos, songs } = memorySongRepos([song], [storedFile('f-g', 'bib.gp', [4, 5, 6])]);
    const f = fakeFactories();

    function Harness() {
      const library = useSongs(repos, f.factories.probeScore);
      return library.loaded ? (
        <GpPlayerScreen
          song={library.songs[0]}
          library={library}
          players={f.factories}
          exercises={[]}
          onBack={vi.fn()}
          onOpenExercise={vi.fn()}
        />
      ) : null;
    }

    render(<Harness />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play' }).hasAttribute('disabled')).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'Rename Back in Black' }));
    const input = screen.getByLabelText('Name');
    fireEvent.keyDown(input, { key: ' ' });
    expect(f.notation.play).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'Highway to Hell' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Highway to Hell' })).toBeTruthy();
    await waitFor(() => expect(songs.rows.get('g')?.title).toBe('Highway to Hell'));
  });

  it('shows the rename button on PDF and ignores Space while typing', async () => {
    const song = songRow('p', { title: 'Aja chart', kind: 'pdf', fileId: 'f-p', fileName: 'aja.pdf' });
    const { repos, songs } = memorySongRepos([song], [storedFile('f-p', 'aja.pdf', [37, 80, 68, 70])]);
    const f = fakeFactories({ pdfPages: 3 });
    const kv = new MemoryKv();

    function Harness() {
      const library = useSongs(repos, f.factories.probeScore);
      return library.loaded ? (
        <PdfViewerScreen
          song={library.songs[0]}
          library={library}
          players={f.factories}
          kv={kv}
          onBack={vi.fn()}
        />
      ) : null;
    }

    render(<Harness />);
    await waitFor(() => expect(f.pdf.renderPage).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Rename Aja chart' }));
    const input = screen.getByLabelText('Name');
    fireEvent.keyDown(input, { key: ' ' });
    expect(screen.getByText('Page 1 of 3')).toBeTruthy();

    fireEvent.change(input, { target: { value: 'Peg chart' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Peg chart' })).toBeTruthy();
    await waitFor(() => expect(songs.rows.get('p')?.title).toBe('Peg chart'));
  });

  it('shows the rename button in StemSongScreen loading state', async () => {
    const song = songRow('s', {
      title: 'Africa',
      kind: 'youtube',
      fileId: null,
      fileName: null,
      youtubeId: 'dQw4w9WgXcQ',
      stem: { id: 'stem-1', drums: false, ready: true },
    });
    const { repos, songs } = memorySongRepos([song]);
    const api = fakeStemApi(stemSong());
    api.song.mockImplementation(() => new Promise(() => undefined));
    const stem = fakeStem({ api });
    const f = fakeFactories();
    const engine = new FakeEngine();

    function Harness() {
      const library = useSongs(repos, f.factories.probeScore);
      return library.loaded ? (
        <StemSongScreen
          song={library.songs[0]}
          library={library}
          stem={stem}
          players={f.factories}
          engine={engine}
          exercises={[]}
          onBack={vi.fn()}
          onOpenExercise={vi.fn()}
        />
      ) : null;
    }

    render(<Harness />);
    expect(await screen.findByText('Getting the song without drums…')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Rename Africa' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Hold the Line' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByRole('heading', { level: 1, name: 'Hold the Line' })).toBeTruthy();
    await waitFor(() => expect(songs.rows.get('s')?.title).toBe('Hold the Line'));
  });
});
