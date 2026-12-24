import { useEffect, useRef, useState } from 'react';
import { TRACKS, type Exercise } from '@tempodojo/core-ladder';
import {
  newSection,
  normalizeRange,
  rangeLabel,
  type LoopRange,
  type Section,
  type Song,
} from '@tempodojo/core-songlab';
import { Sheet } from '@tempodojo/ui-kit';
import { TRACK_LABEL } from '../ladder/labels';
import { sameRange } from './SectionClean';
import './sections.css';

export interface SectionsSheetProps {
  open: boolean;
  song: Song;
  currentRange: LoopRange | null;
  /** The range is playing round, not only set. */
  looping?: boolean;
  exercises: Exercise[];
  onChange: (sections: Section[]) => void;
  onLoop: (s: Section) => void;
  onOpenExercise: (ex: Exercise) => void;
  onClose: () => void;
  confirm?: (m: string) => boolean;
  makeId?: () => string;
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
  exercises,
  onChange,
  onLoop,
  onOpenExercise,
  onClose,
  confirm = defaultConfirm,
  makeId = defaultMakeId,
}: SectionsSheetProps) {
  const defaultName = `Section ${song.sections.length + 1}`;
  const [newName, setNewName] = useState(defaultName);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNewName(`Section ${song.sections.length + 1}`);
    }
  }, [open, song.sections.length]);

  useEffect(() => {
    if (open) {
      setEditingId(null);
    }
  }, [open]);

  const matchingSection = currentRange
    ? song.sections.find((s) => sameRange(s.range, currentRange)) ?? null
    : null;

  const handleSave = () => {
    if (!currentRange) return;
    const trimmed = newName.trim() || defaultName;
    const section = newSection(
      trimmed,
      normalizeRange(currentRange, {}),
      makeId(),
    );
    onChange([...song.sections, section]);
  };

  return (
    <Sheet open={open} title="Sections" onClose={onClose}>
      <section className="field">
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
              looping && currentRange !== null && sameRange(section.range, currentRange);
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
                    aria-label={`Loop ${section.name}`}
                    aria-current={matches ? 'true' : undefined}
                    onClick={() => onLoop(section)}
                  >
                    <span className="section-name">{section.name}</span>
                    <span className="section-meta">
                      <span>{rangeLabel(section.range)}</span>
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
                    onClick={() =>
                      setEditingId(editing ? null : section.id)
                    }
                  >
                    {editing ? 'Close' : 'Edit'}
                  </button>
                </div>

                {linked && (
                  <button
                    type="button"
                    className="section-exercise-link"
                    onClick={() => onOpenExercise(linked)}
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
    </Sheet>
  );
}
