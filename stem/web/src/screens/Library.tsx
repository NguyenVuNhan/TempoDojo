import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { api, SignedOut } from '../api';
import { matches } from '../findSongs';
import { Icon, IconButton } from '../Icon';
import { createLibraryMemory, type LibraryMemory } from '../libraryMemory';
import { ACCEPT_AUDIO, SONG_LIMIT_TEXT } from '../songFiles';
import { DELETED, type Song, type WorkerState } from '../types';
import { createUploads, type Uploads } from '../uploads';
import { isYouTubeLink } from '../youtube';
import { AddLink } from './AddLink';
import { DeleteSong } from './DeleteSong';
import { EmptyLibrary } from './EmptyLibrary';
import { SearchSongs } from './SearchSongs';
import { songHint } from './songHint';
import { SongMenu } from './SongMenu';
import { useLibrarySongs } from './useLibrarySongs';

const SEARCH_AFTER = 8;
const NEW_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function isNewSong(song: Song, now: number): boolean {
  if (song.status !== 'ready' || song.openedAt !== null) return false;
  const added = Date.parse(song.addedAt);
  return Number.isFinite(added) && now - added <= NEW_DAYS_MS;
}

const WAITING_TEXT: Record<WorkerState, string> = {
  ok: 'Waiting',
  away: 'Waiting for the PC',
  outdated: 'The PC needs updating',
};

type RenameDraft = { song: Song; title: string; artist: string };
type PendingDelete = { song: Song; opener: HTMLButtonElement; index: number };

function pickRecentIds(songs: Song[], openedId: string | null = null): string[] {
  const recent = songs
    .filter((song): song is Song & { openedAt: number } =>
      song.status === 'ready' && typeof song.openedAt === 'number' && Number.isFinite(song.openedAt))
    .sort((a, b) => b.openedAt - a.openedAt)
    .map((song) => song.id);
  const opened = openedId && songs.find((song) => song.id === openedId && song.status === 'ready');
  if (!opened) return recent.slice(0, 3);
  return [opened.id, ...recent.filter((id) => id !== opened.id)].slice(0, 3);
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)));
}

function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const editable = target.closest('[contenteditable]');
  return editable !== null && editable.getAttribute('contenteditable') !== 'false';
}

export function Library({
  me,
  menu,
  onOpen,
  phone = false,
  uploads,
  memory,
  paused = false,
}: {
  me: { name: string; owner: boolean };
  menu: ReactNode;
  onOpen: (id: string) => void;
  phone?: boolean;
  uploads?: Uploads;
  memory?: LibraryMemory;
  paused?: boolean;
}) {
  const [localUploads] = useState(createUploads);
  const uploadStore = uploads ?? localUploads;
  const [localMemory] = useState(createLibraryMemory);
  const memoryStore = memory ?? localMemory;
  const [initialMemory] = useState(() => memoryStore.get());
  const uploadRows = useSyncExternalStore(uploadStore.subscribe, uploadStore.getSnapshot);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState({ message: '', number: 0 });
  const [showAddLink, setShowAddLink] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [scrolled, setScrolled] = useState(() =>
    initialMemory.songs !== null ? initialMemory.scrollY > 0 : window.scrollY > 0,
  );

  const [draft, setDraft] = useState<RenameDraft | null>(null);
  const [savingRename, setSavingRename] = useState(false);
  const [rowErrors, setRowErrors] = useState(new Map<string, string>());

  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [retrying, setRetrying] = useState(new Set<string>());
  const [query, setQuery] = useState(initialMemory.query);
  const [recentReady, setRecentReady] = useState(() => initialMemory.songs !== null);
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    initialMemory.songs ? pickRecentIds(initialMemory.songs, initialMemory.openedId) : [],
  );

  const libraryRef = useRef<HTMLElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  const announce = useCallback((message: string) => {
    setAnnouncement((prev) => ({ message, number: prev.number + 1 }));
  }, []);
  const { songs, songsRef, worker, loadState, showLoading, refreshFailures, refresh, changeSong } =
    useLibrarySongs(paused, announce, memoryStore);

  // Snapshot recent songs once when the library first loads so refreshes do not reshuffle rows.
  if (!recentReady && loadState.status === 'ready') {
    setRecentReady(true);
    setRecentIds(pickRecentIds(songs, initialMemory.openedId));
  }

  const showSearch = songs.length > SEARCH_AFTER || query.length > 0;
  const isSearching = query.trim().length > 0;
  const matchedSongs = isSearching ? songs.filter((song) => matches(song, query)) : songs;
  const songById = new Map(songs.map((song) => [song.id, song]));
  const recentSongs = recentIds
    .map((id) => songById.get(id))
    .filter((song): song is Song => song !== undefined && song.status === 'ready');
  const showRecent = songs.length > SEARCH_AFTER && !isSearching && recentSongs.length > 0;
  const recentIdSet = new Set(recentSongs.map((song) => song.id));
  const otherSongs = showRecent ? songs.filter((song) => !recentIdSet.has(song.id)) : songs;
  const visibleSongs = isSearching ? matchedSongs : songs;
  const shownSongs = isSearching ? matchedSongs : showRecent ? [...recentSongs, ...otherSongs] : songs;
  const shownSongsRef = useRef(shownSongs);
  shownSongsRef.current = shownSongs;
  const matchedCountRef = useRef(matchedSongs.length);
  matchedCountRef.current = matchedSongs.length;

  useEffect(() => {
    if (!isSearching) return;
    const timer = window.setTimeout(() => {
      const count = matchedCountRef.current;
      if (count === 0) announce(`No songs match "${query}".`);
      else announce(count === 1 ? `1 song matches "${query}".` : `${count} songs match "${query}".`);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [announce, isSearching, query]);

  useEffect(() => {
    if (phone || !showSearch || paused || pendingDelete) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      const active = document.activeElement instanceof Element ? document.activeElement : null;
      const blocked = (el: Element | null) =>
        el !== null && (
          isEditableTarget(el) ||
          el instanceof HTMLSelectElement ||
          el.closest('[role="menu"], .menu-list, [role="dialog"], dialog') !== null
        );
      if (blocked(target) || blocked(active)) return;
      event.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paused, pendingDelete, phone, showSearch]);

  const updateQuery = (next: string) => {
    setQuery(next);
    memoryStore.saveQuery(next);
  };

  const clearSearch = () => {
    updateQuery('');
    if (songsRef.current.length > SEARCH_AFTER) {
      searchInputRef.current?.focus();
    } else {
      focusAfterRender.current = () => addButtonRef.current?.focus();
    }
  };

  const openYouTube = () => {
    if (showAddLink) {
      libraryRef.current?.querySelector<HTMLInputElement>('.library-link input')?.focus();
    } else {
      setShowAddLink(true);
    }
  };

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 0);
      memoryStore.saveScroll(y);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [memoryStore]);

  useLayoutEffect(() => {
    if (initialMemory.songs === null) return;
    if (initialMemory.scrollY > 0) {
      window.scrollTo(0, initialMemory.scrollY);
      setScrolled(true);
    }
    if (initialMemory.openedId) {
      rowControl(initialMemory.openedId, '.song-open:enabled')?.focus({ preventScroll: true });
      // Only the next return from a song brings it back, not one from another screen.
      memoryStore.saveOpened(null);
    }
  }, [initialMemory, memoryStore]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      localUploads.clear();
      localMemory.clear();
    };
  }, [localUploads, localMemory]);

  /** Shows a song that was just added. Says so when it was there already. */
  const showAdded = useCallback((song: Song, atTop: boolean) => {
    const before = songsRef.current.find((item) => item.id === song.id);
    changeSong(song.id, song, atTop && !before);
    // One that failed before is simply tried again.
    const there = before !== undefined && before.status !== 'failed';
    const why = song.soundOnly ? ', without the picture, because it was added in TempoDojo' : '';
    if (there) setNotice(`"${song.title}" is already in your library${why}.`);
    return !there;
  }, [changeSong, songsRef]);

  useLayoutEffect(() => uploadStore.onFinished((song) => {
    if (!showAdded(song, true)) return;
    const finished = `Upload finished for "${song.title}".`;
    announce(song.status === 'failed' ? `${finished} The song failed.` : finished);
  }), [announce, showAdded, uploadStore]);

  useLayoutEffect(() => {
    const restore = focusAfterRender.current;
    focusAfterRender.current = null;
    restore?.();
  });

  const addLink = useCallback(async (link: string): Promise<boolean> => {
    setError(null);
    setNotice(null);
    try {
      const song = await api.addLink(link.trim());
      if (!mountedRef.current) return false;
      showAdded(song, false);
      return true;
    } catch (err: unknown) {
      if (!mountedRef.current) return false;
      if (err instanceof SignedOut) return false;
      setError(errorMessage(err, 'Could not add this link.'));
      return false;
    }
  }, [showAdded]);

  useEffect(() => {
    if (pendingDelete || paused) return;
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!isYouTubeLink(text)) return;
      event.preventDefault();
      void addLink(text);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [addLink, paused, pendingDelete]);

  const addFiles = useCallback((files: FileList) => {
    setNotice(null);
    uploadStore.add(files);
  }, [uploadStore]);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (!paused && !pendingDelete && event.target.files?.length) addFiles(event.target.files);
    // Reset so selecting the same file again still triggers onChange.
    event.target.value = '';
  };

  useEffect(() => {
    let depth = 0;
    const canUpload = !paused && !pendingDelete;
    const carriesFiles = ({ dataTransfer }: DragEvent) =>
      Boolean(dataTransfer?.files?.length || Array.from(dataTransfer?.types ?? []).includes('Files'));
    const reset = () => {
      depth = 0;
      setDragActive(false);
    };
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth += 1;
      if (canUpload) setDragActive(true);
    };
    const over = (event: DragEvent) => {
      if (carriesFiles(event)) event.preventDefault();
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) reset();
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      reset();
      const files = event.dataTransfer?.files;
      if (canUpload && files?.length) addFiles(files);
    };
    reset();
    window.addEventListener('dragenter', enter, true);
    window.addEventListener('dragover', over, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('dragend', reset, true);
    return () => {
      window.removeEventListener('dragenter', enter, true);
      window.removeEventListener('dragover', over, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('dragend', reset, true);
    };
  }, [addFiles, paused, pendingDelete]);

  const rowControl = (id: string, selector: string) => {
    const rows = libraryRef.current?.querySelectorAll<HTMLElement>('[data-song-id]');
    const row = Array.from(rows ?? []).find((item) => item.dataset.songId === id);
    return row?.querySelector<HTMLElement>(selector);
  };

  const focusRename = (id: string) => {
    focusAfterRender.current = () => {
      const control = rowControl(id, '.song-rename:enabled, .song-menu > button:enabled');
      (control ?? addButtonRef.current)?.focus();
    };
  };

  const focusNeighbor = (id: string, fallbackIndex: number) => {
    const list = shownSongsRef.current;
    const index = list.findIndex((song) => song.id === id);
    const next = list[index < 0 ? fallbackIndex : index + 1];
    const previous = list[(index < 0 ? fallbackIndex : index) - 1];
    focusAfterRender.current = () => {
      const selector = '.song-open:enabled, .song-menu > button:enabled';
      const control = (next && rowControl(next.id, selector)) ?? (previous && rowControl(previous.id, selector));
      (control ?? addButtonRef.current)?.focus();
    };
  };

  const setRowError = (id: string, message: string | null) => {
    setRowErrors((prev) => {
      const next = new Map(prev);
      if (message) next.set(id, message);
      else next.delete(id);
      return next;
    });
  };

  const removeGone = (song: Song) => {
    changeSong(song.id, null);
    if (memoryStore.get().openedId === song.id) memoryStore.saveOpened(null);
    setRecentIds(pickRecentIds(songsRef.current, memoryStore.get().openedId));
    setRowError(song.id, null);
    setNotice(`"${song.title}" was already deleted.`);
  };

  const saveRename = async ({ song, title, artist }: RenameDraft, switching = false) => {
    setSavingRename(true);
    setRowError(song.id, null);
    try {
      const updated = await api.rename(song.id, { title, artist });
      if (!mountedRef.current) return false;
      changeSong(updated.id, updated);
      if (song.title !== updated.title || song.artist !== updated.artist) {
        announce(`"${song.title}" was renamed${song.title === updated.title ? '.' : ` to "${updated.title}".`}`);
      }
      return true;
    } catch (err: unknown) {
      if (!mountedRef.current || err instanceof SignedOut) return false;
      if (err instanceof Error && err.message === DELETED) {
        if (!switching) focusNeighbor(song.id, 0);
        removeGone(song);
        return true;
      }
      focusAfterRender.current = () => rowControl(song.id, 'input')?.focus();
      setRowError(song.id, errorMessage(err, 'Could not rename song.'));
      return false;
    } finally {
      if (mountedRef.current) setSavingRename(false);
    }
  };

  const startRename = async (song: Song) => {
    if (savingRename || retrying.has(song.id)) return;
    if (draft) {
      const title = draft.title.trim();
      const artist = draft.artist.trim();
      const changed = title !== draft.song.title || artist !== draft.song.artist;
      if (title && changed && !await saveRename({ ...draft, title, artist }, true)) return;
      setRowError(draft.song.id, null);
    }
    setRowError(song.id, null);
    setDraft({ song, title: song.title, artist: song.artist });
  };

  const cancelRename = () => {
    if (!draft || savingRename) return;
    focusRename(draft.song.id);
    setRowError(draft.song.id, null);
    setDraft(null);
  };

  const handleEditKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelRename();
    }
  };

  const handleRenameSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || savingRename) return;
    const title = draft.title.trim();
    const artist = draft.artist.trim();
    if (!title || !await saveRename({ ...draft, title, artist })) return;
    if (songsRef.current.some((song) => song.id === draft.song.id)) focusRename(draft.song.id);
    setDraft(null);
  };

  const handleRetry = async (song: Song) => {
    const { id } = song;
    setRetrying((prev) => new Set(prev).add(id));
    setRowError(id, null);
    try {
      const updated = await api.retry(id);
      if (!mountedRef.current) return;
      changeSong(id, updated);
    } catch (err: unknown) {
      if (!mountedRef.current) return;
      if (err instanceof SignedOut) return;
      if (err instanceof Error && err.message === DELETED) {
        focusNeighbor(id, 0);
        removeGone(song);
      } else {
        setRowError(id, errorMessage(err, 'Could not retry song.'));
      }
    } finally {
      if (mountedRef.current) setRetrying((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const openDelete = (song: Song, opener: HTMLButtonElement) => {
    if (retrying.has(song.id)) return;
    setPendingDelete({ song, opener, index: shownSongsRef.current.findIndex((item) => item.id === song.id) });
  };

  const closeDelete = () => {
    if (!pendingDelete) return;
    const { opener, song, index } = pendingDelete;
    if (opener.isConnected) focusAfterRender.current = () => opener.focus();
    else focusNeighbor(song.id, index);
    setPendingDelete(null);
  };

  const finishDelete = () => {
    if (!pendingDelete) return;
    const { song, index } = pendingDelete;
    focusNeighbor(song.id, index);
    changeSong(song.id, null);
    if (memoryStore.get().openedId === song.id) memoryStore.saveOpened(null);
    setRecentIds(pickRecentIds(songsRef.current, memoryStore.get().openedId));
    setRowError(song.id, null);
    announce(`"${song.title}" was deleted.`);
    setPendingDelete(null);
  };

  const renderSongRow = (song: Song) => {
    const isReady = song.status === 'ready';
    const isDownloading = song.status === 'downloading';
    const isWorking = isDownloading || song.status === 'splitting';
    const isFailed = song.status === 'failed';
    const isPaused = isWorking && worker !== 'ok';
    const percent = clampPercent(song.progress);
    let statusText: string;
    switch (song.status) {
      case 'waiting': statusText = WAITING_TEXT[worker]; break;
      case 'ready': statusText = 'Ready'; break;
      case 'failed': statusText = song.error || 'Splitting failed.'; break;
      case 'downloading':
        statusText = isPaused ? 'Paused, waiting for the PC' : `Downloading, ${percent}%`;
        break;
      case 'splitting':
        statusText = isPaused ? `Paused at ${percent}%, waiting for the PC` : `Splitting, ${percent}%`;
        break;
    }
    const rowError = rowErrors.get(song.id);
    const hint = songHint({ song, songs, worker, owner: me.owner });

    if (me.owner && draft?.song.id === song.id) {
      return (
        <li key={song.id} className="song" data-song-id={song.id}>
          <form
            className="song-edit"
            onSubmit={(event) => void handleRenameSubmit(event)}
          >
            <div className="song-edit-fields">
              <label>
                Title
                <input
                  className="song-edit-input"
                  type="text"
                  value={draft.title}
                  readOnly={savingRename}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  onKeyDown={handleEditKeyDown}
                  autoFocus
                />
              </label>
              <label>
                Artist
                <input
                  className="song-edit-input"
                  type="text"
                  value={draft.artist}
                  readOnly={savingRename}
                  onChange={(event) => setDraft({ ...draft, artist: event.target.value })}
                  onKeyDown={handleEditKeyDown}
                />
              </label>
            </div>
            <div className="song-edit-actions">
              <button
                type="submit"
                className="primary song-save"
                disabled={savingRename || !draft.title.trim()}
              >
                {savingRename ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={cancelRename} disabled={savingRename}>
                Cancel
              </button>
            </div>
          </form>
          {rowError && <p className="song-row-error" role="alert">{rowError}</p>}
        </li>
      );
    }

    const duration = formatDuration(song.duration);
    const details = phone ? [song.artist, duration].filter(Boolean).join(' · ') : song.artist;
    const isNew = isNewSong(song, Date.now());
    const retry = me.owner && isFailed && (
      <button
        type="button"
        className="song-retry"
        onClick={() => void handleRetry(song)}
        disabled={retrying.has(song.id)}
      >
        {song.sameAs ? 'Split anyway' : 'Try again'}
      </button>
    );

    return (
      <li key={song.id} className={isReady ? 'song song-ready' : 'song'} data-song-id={song.id}>
        <button
          type="button"
          className="song-open"
          disabled={!isReady}
          onClick={() => {
            if (!isReady) return;
            memoryStore.saveScroll(window.scrollY);
            memoryStore.saveQuery(query);
            memoryStore.saveOpened(song.id);
            onOpen(song.id);
          }}
        >
          {isReady && <Icon name="play" className="song-play" />}
          <span className="song-copy">
            <b className="song-title">{song.title}</b>{' '}
            {(isNew || details) && (
              <span className="song-meta">
                {isNew && <span className="song-new">New</span>}
                {isNew && details && ' '}
                {details && <span className="song-artist">{details}</span>}
              </span>
            )}
          </span>
        </button>
        {!phone && <span className="song-duration">{duration}</span>}
        {isReady ? (
          <span className="sr-only">{statusText}</span>
        ) : (
          <div className="song-status-line">
            <span className={isFailed ? 'song-status song-status-failed' : 'song-status'}>
              {statusText}
            </span>
            {retry}
          </div>
        )}
        {hint && <p className="song-hint">{hint}</p>}
        {me.owner && (
          <div className="song-actions">
            {phone ? (
              <SongMenu
                title={song.title}
                disabled={retrying.has(song.id)}
                onRename={() => void startRename(song)}
                onDelete={(opener) => openDelete(song, opener)}
              />
            ) : (
              <>
                <IconButton
                  icon="edit"
                  className="song-rename"
                  label={`Rename ${song.title}`}
                  onClick={() => void startRename(song)}
                  disabled={retrying.has(song.id)}
                />
                <IconButton
                  icon="delete"
                  label={`Delete ${song.title}`}
                  onClick={(event) => openDelete(song, event.currentTarget)}
                  disabled={retrying.has(song.id)}
                />
              </>
            )}
          </div>
        )}
        {isWorking && (
          <progress
            className={isPaused ? 'prog prog-paused' : 'prog'}
            max={100}
            value={percent}
            aria-label={`${isDownloading ? 'Downloading' : 'Splitting'} progress for ${song.title}`}
          />
        )}
        {rowError && <p className="song-row-error" role="alert">{rowError}</p>}
      </li>
    );
  };

  const uploadRowElements = uploadRows.map((upload) => {
    const retry = upload.error && upload.canRetry && (
      <button
        type="button"
        className="song-retry"
        aria-label={`Try ${upload.name} again`}
        onClick={() => uploadStore.retry(upload.id)}
      >
        Try again
      </button>
    );
    return (
      <li key={`upload-${upload.id}`} className="song song-upload">
        <div className="song-open">
          <div className="song-copy">
            <b className="song-title">{upload.name}</b>
          </div>
        </div>
        <div className="song-status-line">
          {upload.error ? (
            <span className="song-status song-status-failed" role="alert">{upload.error}</span>
          ) : (
            <span className="song-status">{`Uploading, ${upload.percent}%`}</span>
          )}
          {retry}
        </div>
        <div className="song-actions">
          <IconButton
            icon="close"
            label={upload.error ? `Dismiss ${upload.name}` : `Cancel upload of ${upload.name}`}
            onClick={() => upload.error ? uploadStore.dismiss(upload.id) : uploadStore.cancel(upload.id)}
          />
        </div>
        {!upload.error && (
          <progress
            className="prog"
            max={100}
            value={upload.percent}
            aria-label={`Upload progress for ${upload.name}`}
          />
        )}
      </li>
    );
  });

  return (
    <main
      ref={libraryRef}
      className={`library${phone ? ' library-phone' : ''}${me.owner ? ' library-owner' : ''}`}
    >
      {!phone && (
        <div
          className={dragActive ? 'drop-overlay drop-overlay-on' : 'drop-overlay'}
          aria-hidden="true"
        >
          <div className="drop-overlay-frame">
            <div className="drop-overlay-title">Drop to add</div>
            <div className="drop-overlay-limits">{SONG_LIMIT_TEXT}</div>
          </div>
        </div>
      )}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        <span key={announcement.number}>{announcement.message}</span>
      </div>
      <header className={scrolled ? 'library-header library-header-scrolled' : 'library-header'}>
        <h1 className="library-title">Library</h1>
        {showSearch && (
          <SearchSongs
            inputRef={searchInputRef}
            value={query}
            onChange={updateQuery}
            onClear={clearSearch}
          />
        )}
        <button
          type="button"
          className="library-add"
          ref={addButtonRef}
          title={SONG_LIMIT_TEXT}
          onClick={() => fileInputRef.current?.click()}
        >
          <Icon name="add" />
          Add song
        </button>
        <IconButton
          icon="link"
          label="Add from YouTube"
          aria-expanded={showAddLink}
          onClick={() => setShowAddLink((open) => !open)}
        />
        <input
          ref={fileInputRef}
          className="library-file-input"
          type="file"
          accept={ACCEPT_AUDIO}
          multiple
          onChange={handleFileChange}
          aria-hidden="true"
          tabIndex={-1}
        />
        {menu}
      </header>

      {showAddLink && (
        <AddLink onAdd={addLink} onClose={() => setShowAddLink(false)} />
      )}

      {error && (
        <div className="library-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div className="library-notice" role="status">
          {notice}
        </div>
      )}

      {!phone && (
        <div className="library-drop-hint">
          <div>Drop audio or MP4 video files here to add them</div>
          <div className="library-drop-limits">{SONG_LIMIT_TEXT}</div>
        </div>
      )}

      {loadState.status === 'loading' && showLoading && <p className="library-empty">Loading songs…</p>}
      {loadState.status === 'error' && (
        <div className="library-load-error">
          <span role="alert">{loadState.message}</span>
          <button type="button" onClick={() => void refresh()}>Try again</button>
        </div>
      )}
      {refreshFailures >= 2 && <p className="library-refresh-note">Not updating. Trying again…</p>}

      {loadState.status === 'ready' && songs.length === 0 && uploadRows.length === 0 && !isSearching && (
        <EmptyLibrary
          worker={worker}
          onChooseFile={() => fileInputRef.current?.click()}
          onPasteLink={openYouTube}
        />
      )}

      {loadState.status === 'ready' && isSearching && matchedSongs.length === 0 && (
        <div className="library-no-match">
          <p>{`No songs match "${query}".`}</p>
          <button type="button" onClick={clearSearch}>Clear search</button>
        </div>
      )}

      {showRecent ? (
        <>
          <h2 className="library-section">Recently practised</h2>
          <ul className="library-list">
            {recentSongs.map(renderSongRow)}
          </ul>
          <h2 className="library-section">Other songs</h2>
          <ul className="library-list">
            {uploadRowElements}
            {otherSongs.map(renderSongRow)}
          </ul>
        </>
      ) : (
        (visibleSongs.length > 0 || uploadRows.length > 0) && (
          <ul className="library-list">
            {uploadRowElements}
            {visibleSongs.map(renderSongRow)}
          </ul>
        )
      )}

      {pendingDelete && !paused && (
        <DeleteSong song={pendingDelete.song} onCancel={closeDelete} onDeleted={finishDelete} />
      )}
    </main>
  );
}
