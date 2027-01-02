import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { TRACKS, type Exercise } from '@tempodojo/core-ladder';
import {
  newSection,
  normalizeRange,
  rangeLabel,
  sectionEnd,
  sectionTitles,
  type LoopRange,
  type Section,
  type Song,
} from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import { TRACK_LABEL } from '../ladder/labels';
import {
  FoundSections,
  useStepBatch,
  type FoundFinding,
} from './FoundSections';
import { sectionNow, type FillSection } from './FillSections';
import { loopName, sectionInLoop } from './section-choice';
import type { TapOptions } from './useSectionChoice';
import { sameRange } from './SectionClean';
import './sections.css';

export type { FoundFinding };

export interface SectionsSheetProps {
  open: boolean;
  song: Song;
  currentRange: LoopRange | null;
  /** The range is playing round, not only set. */
  looping?: boolean;
  /** Current playback time in seconds, for `aria-current` on the playing section. */
  time?: number;
  exercises: Exercise[];
  onChange: (sections: Section[]) => void;
  onLoop: (s: Section) => void;
  /** Shared multi-section choice handler when controlled by the parent screen. */
  onChooseSection?: (row: FillSection, opts: TapOptions) => void;
  /** Ends any active multi-section choice when another control or sheet close is used. */
  onEndChoice?: (byKey?: boolean) => void;
  onOpenExercise: (ex: Exercise) => void;
  onClose: () => void;
  confirm?: (m: string) => boolean;
  makeId?: () => string;
  docked?: boolean;
  finding?: FoundFinding;
}

const defaultConfirm = (m: string) => window.confirm(m);
const defaultMakeId = () => crypto.randomUUID();

interface SectionEditorProps {
  section: Section;
  exercises: Exercise[];
  onRename: (name: string) => void;
  onLinkExercise: (exerciseId: string | null) => void;
  onDelete: () => void;
  onClose: () => void;
}

function SectionEditor({
  section,
  exercises,
  onRename,
  onLinkExercise,
  onDelete,
  onClose,
}: SectionEditorProps) {
  const [draft, setDraft] = useState(section.name);
  const lastCommittedRef = useRef(section.name);
  const cancelledRef = useRef(false);

  useEffect(() => {
    setDraft(section.name);
    lastCommittedRef.current = section.name;
  }, [section.name]);

  const commit = () => {
    if (cancelledRef.current) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === section.name || trimmed === lastCommittedRef.current) {
      setDraft(section.name);
      return;
    }
    lastCommittedRef.current = trimmed;
    setDraft(trimmed);
    onRename(trimmed);
  };

  return (
    <div className="section-editor">
      <label className="section-input-field">
        <span className="field-label">Name</span>
        <input
          type="text"
          value={draft}
          onChange={(e) => {
            cancelledRef.current = false;
            setDraft(e.target.value);
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              cancelledRef.current = true;
              setDraft(section.name);
              onClose();
            }
          }}
        />
      </label>

      <label className="section-select-field">
        <span className="field-label">Linked exercise</span>
        <select
          value={section.exerciseId ?? ''}
          onChange={(e) => onLinkExercise(e.target.value || null)}
        >
          <option value="">None</option>
          {TRACKS.map((track) => {
            const items = exercises.filter((ex) => ex.track === track);
            if (items.length === 0) return null;
            return (
              <optgroup key={track} label={TRACK_LABEL[track]}>
                {items.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.name}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </select>
      </label>

      <button type="button" className="section-delete" onClick={onDelete}>
        Delete section
      </button>
    </div>
  );
}

/** Sheet for saving the current loop as a section and managing saved sections. */
export function SectionsSheet({
  open,
  song,
  currentRange,
  looping = true,
  time,
  exercises,
  onChange,
  onLoop,
  onChooseSection,
  onEndChoice,
  onOpenExercise,
  onClose,
  confirm = defaultConfirm,
  makeId = defaultMakeId,
  docked = false,
  finding,
}: SectionsSheetProps) {
  const ownHeadingId = useId();
  const found = finding?.tools.found ?? null;
  const readyFound = found?.state === 'ready' ? found : null;
  const batch = useStepBatch(readyFound, finding?.tools, open);
  const foundTitles = useMemo(() => sectionTitles(batch.list), [batch.list]);

  const allTimeRows = useMemo<FillSection[]>(() => {
    const rows: FillSection[] = [];
    if (readyFound) {
      batch.list.forEach((part, i) => {
        const start = Math.max(0, part.start + readyFound.shift);
        const end = Math.max(0, sectionEnd(batch.list, i, readyFound.duration) + readyFound.shift);
        if (end > start) {
          rows.push({ id: `found-${part.id}`, title: foundTitles[i], start, end, own: false });
        }
      });
    }
    for (const s of song.sections) {
      if (s.range.kind !== 'time') continue;
      const start = Math.min(s.range.startSec, s.range.endSec);
      const end = Math.max(s.range.startSec, s.range.endSec);
      if (end > start) {
        rows.push({ id: `own-${s.id}`, title: s.name, start, end, own: true });
      }
    }
    return rows.sort((a, b) => a.start - b.start || a.end - b.end);
  }, [readyFound, batch.list, foundTitles, song.sections]);

  const nowId = useMemo(
    () => (time !== undefined ? sectionNow(allTimeRows, time)?.id ?? null : null),
    [allTimeRows, time],
  );

  const duplicateTitles = useMemo(() => {
    const counts = new Map<string, number>();
    const add = (title: string) => counts.set(title, (counts.get(title) ?? 0) + 1);
    if (readyFound) foundTitles.forEach(add);
    song.sections.forEach((s) => add(s.name));
    return new Set([...counts.entries()].filter(([, n]) => n > 1).map(([title]) => title));
  }, [readyFound, foundTitles, song.sections]);

  const suggestedName = useMemo(() => {
    if (!looping || !currentRange || currentRange.kind !== 'time') return null;
    return loopName({ start: currentRange.startSec, end: currentRange.endSec }, allTimeRows)?.text ?? null;
  }, [looping, currentRange, allTimeRows]);

  const defaultName = suggestedName ?? `Section ${song.sections.length + 1}`;
  const [newName, setNewName] = useState(defaultName);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingFoundId, setEditingFoundId] = useState<string | null>(null);

  const findingToolsRef = useRef(finding?.tools);
  findingToolsRef.current = finding?.tools;

  useEffect(() => {
    if (open) {
      setNewName(defaultName);
    }
  }, [open, defaultName]);

  useEffect(() => {
    if (open) {
      setEditingId(null);
      setEditingFoundId(null);
    }
  }, [open]);

  useEffect(() => {
    if (open && found?.state === 'waiting') {
      findingToolsRef.current?.look();
    }
  }, [open, found?.state]);

  const matchingSection = currentRange
    ? song.sections.find((s) => sameRange(s.range, currentRange)) ?? null
    : null;

  const handleSave = () => {
    if (!currentRange) return;
    onEndChoice?.(false);
    const trimmed = newName.trim() || defaultName;
    const section = newSection(
      trimmed,
      normalizeRange(currentRange, {}),
      makeId(),
    );
    onChange([...song.sections, section]);
  };

  const handleClose = () => {
    onEndChoice?.(false);
    batch.flush();
    onClose();
  };

  const showFound = Boolean(finding && found);
  const headerActions = readyFound ? (
    <button
      type="button"
      className="sheet-done sheet-undo"
      disabled={!batch.canUndo}
      onClick={() => {
        onEndChoice?.(false);
        batch.undo();
      }}
    >
      Undo
    </button>
  ) : undefined;

  return (
    <Sheet
      open={open}
      docked={docked}
      title="Sections"
      actions={headerActions}
      onClose={handleClose}
    >
      {finding && found && (
        <FoundSections
          songId={song.id}
          found={found}
          finding={finding}
          batch={batch}
          currentRange={currentRange}
          looping={looping}
          nowId={nowId}
          duplicateTitles={duplicateTitles}
          onChooseSection={onChooseSection}
          onEndChoice={onEndChoice}
          editingId={editingFoundId}
          onEditChange={(id) => {
            if (id) setEditingId(null);
            setEditingFoundId(id);
          }}
          makeId={makeId}
        />
      )}

      <section className="field" aria-labelledby={showFound ? ownHeadingId : undefined}>
        {showFound && (
          <h3 id={ownHeadingId} className="field-label">
            Your sections
          </h3>
        )}
        {!currentRange ? (
          <p className="empty-note">
            Set a loop first, then save it here as a section.
          </p>
        ) : matchingSection ? (
          <p className="empty-note">
            This loop is saved as {matchingSection.name}.
          </p>
        ) : (
          <>
            <form
              className="section-new"
              onSubmit={(e) => {
                e.preventDefault();
                handleSave();
              }}
            >
              <input
                type="text"
                aria-label="Section name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button type="submit" className="section-save">
                Save loop
              </button>
            </form>
            <p className="section-new-range">{rangeLabel(currentRange)}</p>
          </>
        )}
      </section>

      <section className="field">
        <ul className="section-list">
          {song.sections.map((section) => {
            const linked = section.exerciseId
              ? exercises.find((ex) => ex.id === section.exerciseId) ?? null
              : null;
            const matches =
              looping &&
              currentRange !== null &&
              (sameRange(section.range, currentRange) ||
                (currentRange.kind === 'time' &&
                  section.range.kind === 'time' &&
                  sectionInLoop(
                    { start: currentRange.startSec, end: currentRange.endSec },
                    true,
                    {
                      id: `own-${section.id}`,
                      title: section.name,
                      start: Math.min(section.range.startSec, section.range.endSec),
                      end: Math.max(section.range.startSec, section.range.endSec),
                      own: true,
                    },
                  )));
            const isPlaying = nowId === `own-${section.id}`;
            const rangeText = rangeLabel(section.range);
            const buttonLabel = duplicateTitles.has(section.name)
              ? `Loop ${section.name}, ${rangeText}`
              : `Loop ${section.name}`;
            const editing = editingId === section.id;

            return (
              <li
                key={section.id}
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
                      if (onChooseSection && section.range.kind === 'time') {
                        onChooseSection(
                          {
                            id: `own-${section.id}`,
                            title: section.name,
                            start: Math.min(section.range.startSec, section.range.endSec),
                            end: Math.max(section.range.startSec, section.range.endSec),
                            own: true,
                          },
                          { byKey: e.detail === 0, extend: e.shiftKey, source: 'sheet' },
                        );
                        return;
                      }
                      onLoop(section);
                    }}
                  >
                    <span className="section-name">{section.name}</span>
                    <span className="section-meta">
                      <span>{rangeText}</span>
                      {section.bestCleanPercent !== null && (
                        <span>Best {section.bestCleanPercent} %</span>
                      )}
                      {matches && <span>Looping</span>}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="section-edit"
                    aria-expanded={editing}
                    aria-label={`Edit ${section.name}`}
                    onClick={() => {
                      onEndChoice?.(false);
                      if (!editing) {
                        batch.flush();
                        setEditingFoundId(null);
                      }
                      setEditingId(editing ? null : section.id);
                    }}
                  >
                    {editing ? 'Close' : 'Edit'}
                  </button>
                </div>

                {linked && (
                  <button
                    type="button"
                    className="section-exercise-link"
                    onClick={() => {
                      onEndChoice?.(false);
                      onOpenExercise(linked);
                    }}
                  >
                    Practise {linked.name}
                  </button>
                )}

                {editing && (
                  <SectionEditor
                    section={section}
                    exercises={exercises}
                    onRename={(name) =>
                      onChange(
                        song.sections.map((s) =>
                          s.id === section.id ? { ...s, name } : s,
                        ),
                      )
                    }
                    onLinkExercise={(exerciseId) =>
                      onChange(
                        song.sections.map((s) =>
                          s.id === section.id ? { ...s, exerciseId } : s,
                        ),
                      )
                    }
                    onDelete={() => {
                      if (confirm(`Delete the section "${section.name}"?`)) {
                        setEditingId(null);
                        onChange(
                          song.sections.filter((s) => s.id !== section.id),
                        );
                      }
                    }}
                    onClose={() => setEditingId(null)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {readyFound && (
        <p className="found-footer">
          STEM keeps your corrections to find out which of its models works best.
        </p>
      )}
    </Sheet>
  );
}
