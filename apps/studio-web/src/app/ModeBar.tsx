import { Fragment, useRef, type KeyboardEvent } from 'react';
import type { Tab } from './useLastTab';

/** Tab ids are stored on the device, so they keep their old names. */
const ITEMS: readonly { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'metro', label: 'Click' },
  { id: 'ladder', label: 'Drill' },
  { id: 'songs', label: 'Song' },
];

export interface ModeBarProps {
  tab: Tab;
  onChange: (tab: Tab) => void;
}

/** Title line: the practice log and the three modes. */
export function ModeBar({ tab, onChange }: ModeBarProps) {
  const refs = useRef<Record<Tab, HTMLButtonElement | null>>({
    today: null,
    ladder: null,
    songs: null,
    metro: null,
  });

  const handleKeyDown = (index: number) => (e: KeyboardEvent<HTMLButtonElement>) => {
    let nextIndex: number | null = null;
    if (e.key === 'ArrowRight') nextIndex = (index + 1) % ITEMS.length;
    else if (e.key === 'ArrowLeft') nextIndex = (index - 1 + ITEMS.length) % ITEMS.length;
    else if (e.key === 'Home') nextIndex = 0;
    else if (e.key === 'End') nextIndex = ITEMS.length - 1;

    if (nextIndex === null) return;
    e.preventDefault();
    const next = ITEMS[nextIndex].id;
    onChange(next);
    refs.current[next]?.focus();
  };

  return (
    <nav className="mode-bar">
      <div role="tablist" aria-label="Sections">
        {ITEMS.map((item, index) => {
          const selected = tab === item.id;
          const showSep = item.id === 'ladder' || item.id === 'songs';
          return (
            <Fragment key={item.id}>
              {showSep && (
                <span className="mode-sep" aria-hidden="true">
                  //
                </span>
              )}
              <button
                ref={(el) => {
                  refs.current[item.id] = el;
                }}
                type="button"
                role="tab"
                id={`tab-${item.id}`}
                aria-controls={`panel-${item.id}`}
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                onClick={() => onChange(item.id)}
                onKeyDown={handleKeyDown(index)}
              >
                {item.id === 'today' ? (
                  <>
                    <svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">
                      <path d="M3 17V11M8 17V6M13 17V9M18 17V3" />
                    </svg>
                    <span className="visually-hidden">Today</span>
                  </>
                ) : (
                  item.label
                )}
              </button>
            </Fragment>
          );
        })}
      </div>
    </nav>
  );
}
