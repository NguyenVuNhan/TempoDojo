export interface ViewButtonProps {
  sheet: boolean;
  onSwitch: () => void;
  filling?: boolean;
}

/** Name the view a press will open, even in the icon-only fullscreen strip. */
export function ViewButton({ sheet, onSwitch, filling }: ViewButtonProps) {
  const label = sheet ? 'Video' : 'Sheet';
  return (
    <button
      type="button"
      className={filling ? 'fill-btn song-view' : 'song-fill song-view'}
      aria-label={label}
      onClick={onSwitch}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {sheet ? (
          <>
            <rect x="2.5" y="5" width="19" height="14" rx="3" />
            <path fill="currentColor" d="M10 9l5 3-5 3Z" />
          </>
        ) : (
          <>
            <path d="M7 17V5h13v10M7 9h13" />
            <circle fill="currentColor" cx="4.5" cy="17" r="2.5" />
            <circle fill="currentColor" cx="17.5" cy="15" r="2.5" />
          </>
        )}
      </svg>
      {!filling && label}
    </button>
  );
}
