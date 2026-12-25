import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { IconButton } from '../Icon';

export function SearchSongs({
  inputRef,
  value,
  onChange,
  onClear,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  value: string;
  onChange: (value: string) => void;
  onClear: () => void;
}) {
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (value) onClear();
    else event.currentTarget.blur();
  };

  return (
    <div className="library-search">
      <input
        ref={inputRef}
        type="search"
        value={value}
        placeholder="Search songs"
        aria-label="Search songs"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      {value && (
        <IconButton
          icon="close"
          label="Clear search"
          className="library-search-clear"
          onClick={onClear}
        />
      )}
    </div>
  );
}
