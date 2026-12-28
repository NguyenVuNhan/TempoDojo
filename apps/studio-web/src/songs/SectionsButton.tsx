import { useId } from 'react';
import { shownList, type FoundSections } from '@tempodojo/core-songlab';

export interface SectionsButtonProps {
  found: FoundSections | null;
  own: number;
  onOpen(): void;
}

function describeSections(found: FoundSections | null, own: number): string {
  const ownSuffix = own > 0 ? ` · ${own} of your own` : '';
  if (!found) {
    return own > 0 ? `${own} of your own` : 'Save a loop as a section';
  }
  if (found.state === 'waiting') {
    return `STEM hasn't looked yet${ownSuffix}`;
  }
  if (found.state === 'none') {
    return `STEM couldn't find parts${ownSuffix}`;
  }
  const count = shownList(found).length;
  const parts = count === 1 ? '1 part' : `${count} parts`;
  if (found.mine?.checked) {
    return `${parts} · checked by you`;
  }
  if (found.mine) {
    return `${parts} · corrected, not checked yet`;
  }
  return `STEM found ${parts} · not checked yet`;
}

/** Entry to the docked Sections sheet, used in Song options and All settings. */
export function SectionsButton({ found, own, onOpen }: SectionsButtonProps) {
  const descId = useId();
  const words = describeSections(found, own);

  return (
    <button
      type="button"
      className="sections-button"
      aria-label="Sections"
      aria-describedby={descId}
      aria-haspopup="dialog"
      onClick={onOpen}
    >
      <span className="sections-button-text">
        <span className="sections-button-title" aria-hidden="true">
          Sections
        </span>
        <span id={descId} className="sections-button-sub">
          {words}
        </span>
      </span>
      <svg
        className="sections-button-arrow"
        viewBox="0 0 20 20"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M7.5 4.5L13 10l-5.5 5.5" />
      </svg>
    </button>
  );
}
