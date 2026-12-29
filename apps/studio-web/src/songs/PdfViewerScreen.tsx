import { useCallback, useEffect, useRef, useState } from 'react';
import type { PracticeSource } from '@tempodojo/core-practice';
import type { Song } from '@tempodojo/core-songlab';
import type { PdfDoc } from '@tempodojo/pdf';
import type { KvRepository } from '@tempodojo/storage';
import { useWakeLock } from '../platform/useWakeLock';
import { SongName } from './SongName';
import type { PlayerFactories, SongLibrary } from './types';
import './song-player.css';
import './pdf-viewer.css';

export interface PdfViewerScreenProps {
  song: Song;
  library: SongLibrary;
  players: PlayerFactories;
  kv: KvRepository;
  onBack: () => void;
  onTransport?: (type: 'play' | 'stop', source: PracticeSource) => void;
}

/** Below this a whole page is too small to read, so a phone on its side fits the width and scrolls. */
const MIN_FIT_HEIGHT = 400;

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/** PDF chart viewer with full-screen page layout, two-page spreads, and Bluetooth page-turner support. */
export function PdfViewerScreen({
  song,
  library,
  players,
  kv,
  onBack,
}: PdfViewerScreenProps) {
  useWakeLock(true);

  const [title, setTitle] = useState(song.title);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState(false);
  const [box, setBox] = useState({ width: 0, height: 0 });

  const stageRef = useRef<HTMLElement>(null);
  const leftCanvasRef = useRef<HTMLCanvasElement>(null);
  const rightCanvasRef = useRef<HTMLCanvasElement>(null);

  const libraryRef = useRef(library);
  libraryRef.current = library;
  const kvRef = useRef(kv);
  kvRef.current = kv;
  const songIdRef = useRef(song.id);
  songIdRef.current = song.id;

  const docRef = useRef<PdfDoc | null>(null);
  const pageRef = useRef(page);
  const spreadRef = useRef(false);

  // Load the PDF on mount and restore the last read page if valid.
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PdfDoc | null = null;

    const open = async () => {
      void libraryRef.current.touch(song.id);
      try {
        if (!song.fileId) {
          if (!cancelled) setError(true);
          return;
        }
        const file = await libraryRef.current.file(song.fileId);
        if (cancelled) return;
        if (!file) {
          setError(true);
          return;
        }
        const nextDoc = await players.pdf(file.bytes);
        if (cancelled) {
          nextDoc.destroy();
          return;
        }
        loadedDoc = nextDoc;
        const saved = await kvRef.current.get<number>(`pdfPage:${song.id}`);
        if (cancelled) {
          nextDoc.destroy();
          loadedDoc = null;
          return;
        }
        const initialPage =
          typeof saved === 'number' && Number.isInteger(saved) && saved >= 1 && saved <= nextDoc.pageCount
            ? saved
            : 1;
        docRef.current = nextDoc;
        pageRef.current = initialPage;
        setPage(initialPage);
        setDoc(nextDoc);
      } catch {
        if (!cancelled) setError(true);
      }
    };

    void open();

    return () => {
      cancelled = true;
      const toDestroy = loadedDoc ?? docRef.current;
      docRef.current = null;
      toDestroy?.destroy();
    };
  }, [song.id, song.fileId, players]);

  // Observe the stage box so the PDF re-renders on resize or orientation change.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setBox((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);

  const pageCount = doc?.pageCount ?? 1;
  const spread = pageCount > 1 && box.width >= 800 && box.width > box.height * 1.3;
  spreadRef.current = spread;
  const scrolls = box.height > 0 && box.height < MIN_FIT_HEIGHT && box.width > box.height;

  const left = spread ? page - ((page - 1) % 2) : page;
  const right = spread && left + 1 <= pageCount ? left + 1 : null;

  useEffect(() => {
    if (!doc) return;
    const maxWidth = box.width > 0 ? Math.max(1, Math.floor(spread ? (box.width - 12) / 2 : box.width) - 2) : 600;
    const maxHeight = box.height > 0 && !scrolls ? Math.max(1, Math.floor(box.height) - 2) : undefined;
    // Leaving mid-render rejects it; there is nothing left to draw on.
    if (leftCanvasRef.current) {
      void doc.renderPage(left, leftCanvasRef.current, maxWidth, maxHeight).catch(() => undefined);
    }
    if (right !== null && rightCanvasRef.current) {
      void doc.renderPage(right, rightCanvasRef.current, maxWidth, maxHeight).catch(() => undefined);
    }
  }, [doc, spread, scrolls, box, left, right]);

  // A new page starts at its top.
  useEffect(() => {
    if (stageRef.current) stageRef.current.scrollTop = 0;
  }, [left]);

  const turn = useCallback((direction: -1 | 1) => {
    const activeDoc = docRef.current;
    if (!activeDoc) return;
    const isSpread = spreadRef.current;
    const currentPage = pageRef.current;
    let next: number;
    if (isSpread) {
      const currentLeft = currentPage - ((currentPage - 1) % 2);
      if ((direction > 0 && currentLeft + 2 > activeDoc.pageCount) || (direction < 0 && currentLeft <= 1)) {
        return;
      }
      next = Math.max(1, Math.min(activeDoc.pageCount, currentLeft + direction * 2));
    } else {
      next = Math.max(1, Math.min(activeDoc.pageCount, currentPage + direction));
    }
    if (next === currentPage) return;
    pageRef.current = next;
    setPage(next);
    void kvRef.current.set(`pdfPage:${songIdRef.current}`, next);
  }, []);

  // Bluetooth page turners and keyboard navigation.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (isEditableTarget(e.target) || document.querySelector('[aria-modal="true"]')) return;

      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        turn(1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'ArrowUp') {
        e.preventDefault();
        turn(-1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [turn]);

  const handleRename = (next: string) => {
    const trimmed = next.trim();
    if (!trimmed || trimmed === title) return;
    setTitle(trimmed);
    void libraryRef.current.rename(songIdRef.current, trimmed);
  };

  const counterText = right !== null ? `Pages ${left}\u2013${right} of ${pageCount}` : `Page ${left} of ${pageCount}`;
  const prevDisabled = !doc || (spread ? left === 1 : page <= 1);
  const nextDisabled = !doc || (spread ? left + 2 > pageCount : page >= pageCount);

  return (
    <main className="hud-screen song-screen pdf-screen">
      <header className="song-head">
        <button type="button" className="back-button" onClick={onBack}>
          Back
        </button>
        <div className="song-id">
          <SongName title={title} onRename={handleRename} />
        </div>
        <p className="pdf-counter">{counterText}</p>
      </header>

      <section className="pdf-stage" data-scrolls={scrolls || undefined} ref={stageRef} aria-label="PDF page">
        {error ? (
          <p className="pdf-alert" role="alert">
            This PDF could not be opened.
          </p>
        ) : (
          <div className="pdf-pages">
            <canvas ref={leftCanvasRef} className="pdf-canvas" />
            {right !== null && <canvas ref={rightCanvasRef} className="pdf-canvas" />}
          </div>
        )}
      </section>

      <nav className="pdf-turn" aria-label="Page navigation">
        <button
          type="button"
          className="pdf-turn-btn pdf-turn-prev"
          aria-label="Previous page"
          disabled={prevDisabled}
          onClick={() => turn(-1)}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M15 5l-7 7 7 7" />
          </svg>
          <span>Previous</span>
        </button>
        <button
          type="button"
          className="pdf-turn-btn pdf-turn-next"
          aria-label="Next page"
          disabled={nextDisabled}
          onClick={() => turn(1)}
        >
          <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 5l7 7-7 7" />
          </svg>
          <span>Next</span>
        </button>
      </nav>
    </main>
  );
}
