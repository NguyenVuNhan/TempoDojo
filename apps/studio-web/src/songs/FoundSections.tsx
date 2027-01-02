import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fillsBefore,
  mergeNext,
  moveStart,
  nearestBar,
  rangeLabel,
  remove,
  rename,
  sectionEnd,
  sectionTitles,
  shownList,
  splitAt,
  stepStart,
  type FoundSection,
  type FoundSections as FoundSectionsData,
  type LoopRange,
  type SectionChange,
  type SectionKind,
} from '@tempodojo/core-songlab';
import type { FoundTools } from '../stem/useFoundSections';
import type { FillSection } from './FillSections';
import { sectionInLoop } from './section-choice';
import type { TapOptions } from './useSectionChoice';

export interface FoundFinding {
  tools: FoundTools;
  time(): number;
  onHear(at: number): void;
  onLoop(start: number, end: number): void;
}

type ChangeStep = Pick<SectionChange, 'op' | 'before' | 'after'>;

interface PendingMove {
  id: string;
  base: FoundSection;
  start: number;
}

export interface StepBatch {
  list: FoundSection[];
  pendingId: string | null;
  hasPending: boolean;
  canUndo: boolean;
  step(part: FoundSection, by: 'beat' | 'bar', direction: -1 | 1, onHear: (at: number) => void): void;
  flush(): void;
  undo(): void;
}

const STEP_BATCH_MS = 1500;
const TIME_POLL_MS = 250;
const MATCH_EPS = 0.06;
const BOUND_EPS = 1e-4;

const NAME_KINDS: readonly { kind: SectionKind; label: string }[] = [
  { kind: 'intro', label: 'Intro' },
  { kind: 'verse', label: 'Verse' },
  { kind: 'prechorus', label: 'Pre-chorus' },
  { kind: 'chorus', label: 'Chorus' },
  { kind: 'bridge', label: 'Bridge' },
  { kind: 'solo', label: 'Solo' },
  { kind: 'inst', label: 'Instrumental' },
  { kind: 'break', label: 'Break' },
  { kind: 'outro', label: 'Outro' },
];

function toVideoTime(splitSec: number, shift: number): number {
  return Math.max(0, splitSec + shift);
}

function formatTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function roundHundredth(sec: number): number {
  return Math.round(sec * 100) / 100;
}

function applyPending(list: FoundSection[], pending: PendingMove | null): FoundSection[] {
  if (!pending) return list;
  let found = false;
  const next = list.map((s) => {
    if (s.id !== pending.id) return s;
    found = true;
    return { ...s, start: pending.start };
  });
  return found ? next : list;
}

/** True when the video's current loop matches this found part (accounting for shift and 0.1 s rounding). */
export function matchesFoundRange(
  currentRange: LoopRange | null,
  start: number,
  end: number,
  shift: number,
): boolean {
  if (!currentRange || currentRange.kind !== 'time') return false;
  const videoStart = toVideoTime(start, shift);
  const videoEnd = toVideoTime(end, shift);
  return (
    Math.abs(currentRange.startSec - videoStart) <= MATCH_EPS &&
    Math.abs(currentRange.endSec - videoEnd) <= MATCH_EPS
  );
}

function isPartChanged(
  part: FoundSection,
  found: FoundSectionsData,
  pendingId: string | null,
): boolean {
  if (!found.mine && pendingId !== part.id) return false;
  const orig = found.list.find((s) => s.id === part.id);
  if (!orig) return true;
  const origName = orig.name?.trim() || undefined;
  const partName = part.name?.trim() || undefined;
  return (
    Math.abs(orig.start - part.start) > BOUND_EPS ||
    orig.kind !== part.kind ||
    origName !== partName
  );
}

function probeSplitId(list: FoundSection[]): string {
  let id = 'split-probe';
  while (list.some((s) => s.id === id)) id += '_';
  return id;
}

/** Batches step-button moves within 1.5 s into a single move change while updating the UI immediately. */
export function useStepBatch(
  found: FoundSectionsData | null,
  tools: FoundTools | undefined,
  open: boolean,
): StepBatch {
  const [pending, setPending] = useState<PendingMove | null>(null);
  const pendingRef = useRef<PendingMove | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const foundRef = useRef(found);
  foundRef.current = found;
  const toolsRef = useRef(tools);
  toolsRef.current = tools;

  const clearTimer = () => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  };

  const flush = useCallback(() => {
    clearTimer();
    const p = pendingRef.current;
    if (!p) return;
    pendingRef.current = null;
    setPending(null);
    if (p.start !== p.base.start) {
      toolsRef.current?.change({
        op: 'move',
        before: [p.base],
        after: [{ ...p.base, start: p.start }],
      });
    }
  }, []);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  // Flush any pending step when the sheet closes or unmounts.
  useEffect(() => {
    if (!open) flush();
  }, [open, flush]);

  useEffect(() => () => flushRef.current(), []);

  // Drop pending move if the underlying run changes or disappears.
  const runKey = found?.state === 'ready' ? found.run : null;
  useEffect(() => {
    clearTimer();
    pendingRef.current = null;
    setPending(null);
  }, [runKey]);

  const baseList = useMemo(() => (found ? shownList(found) : []), [found]);
  const list = useMemo(() => applyPending(baseList, pending), [baseList, pending]);

  const step = useCallback(
    (part: FoundSection, by: 'beat' | 'bar', direction: -1 | 1, onHear: (at: number) => void) => {
      const curFound = foundRef.current;
      if (!curFound || curFound.state !== 'ready') return;

      if (pendingRef.current && pendingRef.current.id !== part.id) {
        flushRef.current();
      }

      const curPending = pendingRef.current;
      const curList = applyPending(shownList(curFound), curPending);
      const curPart = curList.find((s) => s.id === part.id);
      if (!curPart) return;

      const to = stepStart(curPart.start, curFound.beats, by, direction);
      const move = moveStart(curList, curPart.id, to, curFound.duration);
      if (!move) return;

      onHear(Math.max(0, to - 2));

      const base = curPending && curPending.id === curPart.id ? curPending.base : curPart;
      clearTimer();
      if (to === base.start) {
        pendingRef.current = null;
        setPending(null);
      } else {
        const next: PendingMove = { id: curPart.id, base, start: to };
        pendingRef.current = next;
        setPending(next);
        timerRef.current = window.setTimeout(() => flushRef.current(), STEP_BATCH_MS);
      }
    },
    [],
  );

  const undo = useCallback(() => {
    if (pendingRef.current) {
      clearTimer();
      pendingRef.current = null;
      setPending(null);
      return;
    }
    toolsRef.current?.undo();
  }, []);

  return {
    list,
    pendingId: pending?.id ?? null,
    hasPending: pending !== null,
    canUndo: pending !== null || Boolean(found && found.undo.length > 0),
    step,
    flush,
    undo,
  };
}

interface FoundPartEditorProps {
  part: FoundSection;
  end: number;
  list: FoundSection[];
  found: FoundSectionsData;
  finding: FoundFinding;
  makeId: () => string;
  onStep(by: 'beat' | 'bar', direction: -1 | 1): void;
  onCommit(step: ChangeStep): void;
  onDelete(step: ChangeStep): void;
  onClose(): void;
}

function FoundPartEditor({
  part,
  end,
  list,
  found,
  finding,
  makeId,
  onStep,
  onCommit,
  onDelete,
  onClose,
}: FoundPartEditorProps) {
  const [nowSplit, setNowSplit] = useState(() => finding.time());
  const [draft, setDraft] = useState(part.name ?? '');
  const lastCommittedRef = useRef(part.name ?? '');
  const cancelledRef = useRef(false);

  useEffect(() => {
    const clean = part.name ?? '';
    setDraft(clean);
    lastCommittedRef.current = clean;
  }, [part.id, part.name]);

  useEffect(() => {
    setNowSplit(finding.time());
    const id = window.setInterval(() => setNowSplit(finding.time()), TIME_POLL_MS);
    return () => window.clearInterval(id);
  }, [finding, part.id]);

  const hasBeats = found.beats.length > 0;
  const hasBars = found.beats.some(([, down]) => down === 1);

  const canStep = (by: 'beat' | 'bar', dir: -1 | 1): boolean => {
    const to = stepStart(part.start, found.beats, by, dir);
    return moveStart(list, part.id, to, found.duration) !== null;
  };

  const startHereSplit = roundHundredth(nowSplit);
  const canStartHere = moveStart(list, part.id, startHereSplit, found.duration) !== null;

  const splitHereSplit = nearestBar(nowSplit, found.beats);
  const splitProbe = probeSplitId(list);
  const canSplitHere =
    splitHereSplit > part.start &&
    splitHereSplit < end &&
    splitAt(list, splitHereSplit, found.duration, splitProbe) !== null;

  const canMerge = mergeNext(list, part.id) !== null;
  const canDelete = remove(list, part.id) !== null;

  const hasOwnName = Boolean(part.name && part.name.trim().length > 0);

  const handleStartHere = () => {
    const t = roundHundredth(finding.time());
    const step = moveStart(list, part.id, t, found.duration);
    if (!step) return;
    onCommit(step);
    finding.onHear(Math.max(0, t - 2));
  };

  const handleSplitHere = () => {
    const t = nearestBar(finding.time(), found.beats);
    if (t <= part.start || t >= end) return;
    let newId = makeId();
    while (!newId || list.some((s) => s.id === newId)) {
      newId = `${newId || 's'}-1`;
    }
    const step = splitAt(list, t, found.duration, newId);
    if (!step) return;
    onCommit(step);
  };

  const handleMerge = () => {
    const step = mergeNext(list, part.id);
    if (step) onCommit(step);
  };

  const handleDelete = () => {
    const step = remove(list, part.id);
    if (step) onDelete(step);
  };

  const handleKindSelect = (kind: SectionKind) => {
    const step = rename(list, part.id, kind);
    if (step) onCommit(step);
  };

  const commitOwnName = () => {
    if (cancelledRef.current) return;
    const trimmed = draft.trim();
    const current = part.name?.trim() ?? '';
    if (trimmed === current || trimmed === lastCommittedRef.current) {
      setDraft(current);
      return;
    }
    const step = rename(list, part.id, part.kind, trimmed || undefined);
    if (!step) {
      setDraft(current);
      return;
    }
    lastCommittedRef.current = trimmed;
    setDraft(trimmed);
    onCommit(step);
  };

  return (
    <div className="found-editor">
      <p className="found-start-label">Start {formatTime(toVideoTime(part.start, found.shift))}</p>

      <div className="found-step-row">
        <button
          type="button"
          className="found-step"
          disabled={!canStep('bar', -1)}
          onClick={() => onStep('bar', -1)}
        >
          {hasBars ? '\u2212 bar' : '\u2212 1 s'}
        </button>
        <button
          type="button"
          className="found-step"
          disabled={!canStep('beat', -1)}
          onClick={() => onStep('beat', -1)}
        >
          {hasBeats ? '\u2212 beat' : '\u2212 0.1 s'}
        </button>
        <button
          type="button"
          className="found-step"
          disabled={!canStep('beat', 1)}
          onClick={() => onStep('beat', 1)}
        >
          {hasBeats ? '+ beat' : '+ 0.1 s'}
        </button>
        <button
          type="button"
          className="found-step"
          disabled={!canStep('bar', 1)}
          onClick={() => onStep('bar', 1)}
        >
          {hasBars ? '+ bar' : '+ 1 s'}
        </button>
      </div>

      <div className="found-action-row">
        <button
          type="button"
          className="found-action"
          disabled={!canStartHere}
          onClick={handleStartHere}
        >
          Start it here {formatTime(toVideoTime(startHereSplit, found.shift))}
        </button>
        <button
          type="button"
          className="found-action"
          disabled={!canSplitHere}
          onClick={handleSplitHere}
        >
          Split here {formatTime(toVideoTime(splitHereSplit, found.shift))}
        </button>
      </div>

      <div className="found-action-row">
        <button
          type="button"
          className="found-action"
          disabled={!canMerge}
          onClick={handleMerge}
        >
          Merge with next
        </button>
        <button
          type="button"
          className="found-action"
          disabled={!canDelete}
          onClick={handleDelete}
        >
          Delete
        </button>
      </div>

      <div className="found-name-group">
        <span className="field-label">Name</span>
        <div className="segmented found-kinds" role="radiogroup" aria-label="Name">
          {NAME_KINDS.map(({ kind, label }) => (
            <label key={kind}>
              <input
                type="radio"
                name={`found-kind-${part.id}`}
                value={kind}
                checked={part.kind === kind && !hasOwnName}
                onChange={() => handleKindSelect(kind)}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <label className="section-input-field">
          <span className="field-label">Own name</span>
          <input
            type="text"
            maxLength={40}
            value={draft}
            onChange={(e) => {
              cancelledRef.current = false;
              setDraft(e.target.value);
            }}
            onBlur={commitOwnName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitOwnName();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                cancelledRef.current = true;
                setDraft(part.name ?? '');
                onClose();
              }
            }}
          />
        </label>
      </div>
    </div>
  );
}

export interface FoundSectionsProps {
  songId: string;
  found: FoundSectionsData;
  finding: FoundFinding;
  batch: StepBatch;
  currentRange: LoopRange | null;
  looping: boolean;
  /** ID of the section currently playing (e.g. `found-s1`), for `aria-current`. */
  nowId?: string | null;
  /** Section titles that appear more than once in the sheet (own + found), disambiguated with their time. */
  duplicateTitles?: ReadonlySet<string>;
  onChooseSection?: (row: FillSection, opts: TapOptions) => void;
  onEndChoice?: (byKey?: boolean) => void;
  editingId: string | null;
  onEditChange(id: string | null): void;
  makeId: () => string;
}

/** Found-sections list, inline correction editor, and "This song is right" check. */
export function FoundSections({
  songId,
  found,
  finding,
  batch,
  currentRange,
  looping,
  nowId = null,
  duplicateTitles,
  onChooseSection,
  onEndChoice,
  editingId,
  onEditChange,
  makeId,
}: FoundSectionsProps) {
  const [wasChecked, setWasChecked] = useState(() => Boolean(found.mine?.checked));

  useEffect(() => {
    setWasChecked(Boolean(found.mine?.checked));
  }, [songId, found.run]);

  useEffect(() => {
    if (found.mine?.checked) setWasChecked(true);
  }, [found.mine?.checked]);

  useEffect(() => {
    if (editingId && !batch.list.some((s) => s.id === editingId)) {
      onEditChange(null);
    }
  }, [editingId, batch.list, onEditChange]);

  const titles = useMemo(() => sectionTitles(batch.list), [batch.list]);

  // fillsBefore returns fills tagged with the *next* section's id; show "Fill at the end" on the section before it.
  const fillsIntoNext = useMemo(() => {
    if (found.state !== 'ready') return new Set<string>();
    const view: FoundSectionsData = found.mine
      ? { ...found, mine: { ...found.mine, list: batch.list } }
      : { ...found, list: batch.list };
    return new Set(fillsBefore(view).map((f) => f.section));
  }, [found, batch.list]);

  if (found.state === 'waiting') {
    return (
      <section className="field">
        <p className="empty-note">
          STEM hasn&apos;t looked for the sections yet. It does that when the PC is free.
        </p>
      </section>
    );
  }

  if (found.state === 'none') {
    return (
      <section className="field">
        <p className="empty-note">STEM couldn&apos;t find sections in this song.</p>
      </section>
    );
  }

  const commitStep = (step: ChangeStep) => {
    batch.flush();
    finding.tools.change(step);
  };

  const toggleEdit = (id: string) => {
    onEndChoice?.(false);
    batch.flush();
    onEditChange(editingId === id ? null : id);
  };

  const handleRight = () => {
    onEndChoice?.(false);
    batch.flush();
    setWasChecked(true);
    finding.tools.right();
  };

  const checkedNow = Boolean(found.mine?.checked && !batch.hasPending);
  const changedSince =
    !checkedNow && (wasChecked || found.unsent.some((c) => c.op === 'right'));

  return (
    <>
      <section className="field">
        <ul className="section-list" aria-label="Found sections">
          {batch.list.map((part, index) => {
            const title = titles[index];
            const end = sectionEnd(batch.list, index, found.duration);
            const isLast = index + 1 === batch.list.length;
            const videoStart = toVideoTime(part.start, found.shift);
            const videoEnd = toVideoTime(end, found.shift);
            const matches =
              looping &&
              (matchesFoundRange(currentRange, part.start, end, found.shift) ||
                (currentRange?.kind === 'time' &&
                  sectionInLoop(
                    { start: currentRange.startSec, end: currentRange.endSec },
                    true,
                    { id: `found-${part.id}`, title, start: videoStart, end: videoEnd, own: false },
                  )));
            const isPlaying = nowId === `found-${part.id}`;
            const rangeText = rangeLabel({ kind: 'time', startSec: videoStart, endSec: videoEnd });
            const buttonLabel = duplicateTitles?.has(title) ? `Loop ${title}, ${rangeText}` : `Loop ${title}`;
            const changed = isPartChanged(part, found, batch.pendingId);
            const editing = editingId === part.id;

            const drumChanges = found.drums.changes.filter(
              (t) =>
                Number.isFinite(t) &&
                t >= part.start - BOUND_EPS &&
                (isLast ? t <= end + BOUND_EPS : t < end - BOUND_EPS),
            );
            const nextPart = isLast ? null : batch.list[index + 1];
            const hasFillAtEnd = nextPart !== null && fillsIntoNext.has(nextPart.id);

            return (
              <li
                key={part.id}
                className="section-row"
                data-looping={matches || undefined}
              >
                <div className="section-head">
                  <button
                    type="button"
                    className="section-loop"
                    aria-label={buttonLabel}
                    aria-current={isPlaying ? 'true' : undefined}
                    aria-pressed={matches}
                    onClick={(e) => {
                      if (onChooseSection) {
                        onChooseSection(
                          { id: `found-${part.id}`, title, start: videoStart, end: videoEnd, own: false },
                          { byKey: e.detail === 0, extend: e.shiftKey, source: 'sheet' },
                        );
                        return;
                      }
                      finding.onLoop(part.start, end);
                    }}
                  >
                    <span className="section-name">{title}</span>
                    <span className="section-meta">
                      <span>{rangeText}</span>
                      <span>{changed ? 'Changed by you' : 'Found by STEM'}</span>
                      {drumChanges.map((t, i) => (
                        <span key={`${t}-${i}`}>
                          Drums change at {formatTime(toVideoTime(t, found.shift))}
                        </span>
                      ))}
                      {hasFillAtEnd && <span>Fill at the end</span>}
                      {matches && <span>Looping</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="section-edit"
                    aria-expanded={editing}
                    aria-label={editing ? 'Close' : `Edit ${title}`}
                    onClick={() => toggleEdit(part.id)}
                  >
                    {editing ? 'Close' : 'Edit'}
                  </button>
                </div>

                {editing && (
                  <FoundPartEditor
                    part={part}
                    end={end}
                    list={batch.list}
                    found={found}
                    finding={finding}
                    makeId={makeId}
                    onStep={(by, dir) => batch.step(part, by, dir, finding.onHear)}
                    onCommit={commitStep}
                    onDelete={(step) => {
                      onEditChange(null);
                      commitStep(step);
                    }}
                    onClose={() => {
                      batch.flush();
                      onEditChange(null);
                    }}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <section className="field found-right">
        {checkedNow ? (
          <p className="found-right-note" role="status">
            Checked. Thank you.
          </p>
        ) : (
          <>
            <p className="found-right-prompt">
              {changedSince
                ? "You changed something since. Press again when it's right."
                : 'Heard the whole song, and every start and name is right?'}
            </p>
            <button type="button" className="found-right-button" onClick={handleRight}>
              This song is right
            </button>
          </>
        )}
      </section>
    </>
  );
}
