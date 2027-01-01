import { StrictMode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AddSongSheet } from './AddSongSheet';
import { SongImportError } from './types';

const url = 'https://youtu.be/dQw4w9WgXcQ';

function setup() {
  const fetchTitle = vi.fn<NonNullable<Parameters<typeof AddSongSheet>[0]['fetchTitle']>>().mockResolvedValue(null);
  const importFile = vi.fn(async () => undefined);
  const onAdd = vi.fn(async () => undefined);
  const onClose = vi.fn();
  const props = { fetchTitle, importFile, onAdd, onClose };
  render(<StrictMode><AddSongSheet open {...props} /></StrictMode>);
  const link = screen.getByLabelText('YouTube link') as HTMLInputElement;
  const file = screen.getByLabelText('Choose a file') as HTMLInputElement;
  const paste = (text: string) => fireEvent.paste(link, { clipboardData: { getData: () => text } });
  return { ...props, link, file, paste };
}

describe('AddSongSheet', () => {
  it('looks up immediately and adds only once in StrictMode', async () => {
    const { link, file, paste, fetchTitle, onAdd, onClose } = setup();
    expect(screen.getByRole('dialog', { name: 'Add a song' })).toBeTruthy();
    expect(link.placeholder).toBe('Paste a link');
    expect(link.inputMode).toBe('url');
    expect(link.type).toBe('text');
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    fetchTitle.mockResolvedValue('Song');
    paste(url);
    expect(fetchTitle).toHaveBeenCalledWith('dQw4w9WgXcQ', expect.any(AbortSignal));
    expect(screen.getByRole('status').textContent).toBe('Getting the title…');
    expect(link.disabled && file.disabled).toBe(true);
    fireEvent.submit(link.form!);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(fetchTitle).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onAdd).toHaveBeenCalledWith({ url, title: 'Song', bpm: null });
  });

  it('reports invalid paste and Enter, clearing errors while typing', () => {
    const { link, paste, fetchTitle } = setup();
    paste('wrong');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('That is not a YouTube link.');
    expect(link.getAttribute('aria-describedby')).toBe(alert.id);
    fireEvent.change(link, { target: { value: '' } });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(link.value).toBe('');
    fireEvent.change(link, { target: { value: 'https://' } });
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.submit(link.form!);
    expect(link.getAttribute('aria-invalid')).toBe('true');
    expect(fetchTitle).not.toHaveBeenCalled();
  });

  it('discards manual titles on edit and allows an empty fallback', async () => {
    const { link, paste, onAdd, onClose } = setup();
    paste(url);
    fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Mine' } });
    expect(screen.getByText('The title could not be found. You can type one.')).toBeTruthy();
    fireEvent.change(link, { target: { value: '' } });
    expect(screen.queryByLabelText('Title')).toBeNull();
    paste(url);
    fireEvent.click(await screen.findByRole('button', { name: 'Add video' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onAdd).toHaveBeenCalledWith({ url, title: '', bpm: null });
  });

  it('aborts on Cancel and ignores a late answer', async () => {
    const { paste, fetchTitle, onClose, onAdd } = setup();
    fetchTitle.mockResolvedValue('Late');
    paste(url);
    const [, signal] = fetchTitle.mock.calls[0];
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(signal.aborted).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(onClose).toHaveBeenCalledOnce();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('accepts all file types and locks both controls until import completes', async () => {
    const { link, file, importFile, onClose } = setup();
    expect(file.hasAttribute('accept')).toBe(false);
    expect(screen.getByText('MP3, WAV, Guitar Pro, MusicXML or PDF')).toBeTruthy();
    const pdf = new File(['%PDF-'], 'chart.pdf');
    fireEvent.change(file, { target: { files: [pdf] } });
    expect(link.disabled && file.disabled).toBe(true);
    fireEvent.change(file, { target: { files: [pdf] } });
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(importFile).toHaveBeenCalledExactlyOnceWith(pdf, expect.any(AbortSignal));
  });

  it('shows why a file was refused and stays open for another try', async () => {
    const { file, importFile, onClose } = setup();
    importFile.mockRejectedValueOnce(new SongImportError('unsupported'));
    fireEvent.change(file, { target: { files: [new File(['x'], 'notes.txt')] } });
    expect((await screen.findByRole('alert')).textContent).toBe('TempoDojo opens Guitar Pro, MusicXML and PDF files.');
    expect(file.disabled).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});
