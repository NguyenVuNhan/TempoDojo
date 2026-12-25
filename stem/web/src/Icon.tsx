import type { ComponentPropsWithRef, ReactNode } from 'react';

export type IconName =
  | 'back'
  | 'add'
  | 'zoomIn'
  | 'zoomOut'
  | 'loop'
  | 'click'
  | 'rewind'
  | 'play'
  | 'pause'
  | 'mute'
  | 'solo'
  | 'undo'
  | 'delete'
  | 'edit'
  | 'more'
  | 'close'
  | 'snap'
  | 'zoomLoop'
  | 'wholeSong'
  | 'earlier'
  | 'later'
  | 'startHere'
  | 'endHere'
  | 'link'
  | 'video'
  | 'expand'
  | 'controls'
  | 'down';

const SHAPES: Record<IconName, ReactNode> = {
  back: <path d="M15 5l-7 7 7 7" />,
  add: <path d="M12 5v14M5 12h14" />,
  zoomIn: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5L21 21M10.5 7.5v6M7.5 10.5h6" />
    </>
  ),
  zoomOut: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="M15.5 15.5L21 21M7.5 10.5h6" />
    </>
  ),
  loop: <path d="M17 2l4 4-4 4M3 11V9a3 3 0 013-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 01-3 3H3" />,
  click: <path d="M8.5 3h7L20 21H4zM12 15l6-9M6 15h12" />,
  rewind: (
    <>
      <path d="M4 4v5h5" />
      <path d="M4.6 9A8.5 8.5 0 1112 20.5" />
      <path
        d="M13.8 9.5h-3.2l-.3 2.8c2.2-.8 3.9.1 3.9 1.7 0 1.8-2.4 2.5-4.1 1.3"
        strokeWidth="1.6"
      />
    </>
  ),
  play: <path d="M8 5l11 7-11 7z" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth="4" />,
  mute: <path d="M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5" />,
  solo: (
    <>
      <path d="M4 15v-2a8 8 0 0116 0v2" />
      <rect x="3" y="14" width="4" height="6" rx="1.5" />
      <rect x="17" y="14" width="4" height="6" rx="1.5" />
    </>
  ),
  undo: <path d="M8 5L3 10l5 5M3 10h11a5 5 0 010 10h-3" />,
  delete: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />,
  edit: <path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" />,
  more: (
    <g fill="currentColor" stroke="none">
      <circle cx="12" cy="5" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="12" cy="19" r="2" />
    </g>
  ),
  close: <path d="m6 6 12 12M18 6 6 18" />,
  snap: <path d="M5 4v8a7 7 0 0014 0V4h-5v8a2 2 0 01-4 0V4zM5 8h5M14 8h5" />,
  zoomLoop: <path d="M7 4H4v16h3M17 4h3v16h-3M7.5 12h9M10 9l-3 3 3 3M14 9l3 3-3 3" />,
  wholeSong: <path d="M3 5v14M21 5v14M6.5 12h11M9.5 8.5L6 12l3.5 3.5M14.5 8.5L18 12l-3.5 3.5" />,
  earlier: <path d="M15 5l-7 7 7 7" />,
  later: <path d="M9 5l7 7-7 7" />,
  startHere: <path d="M9 4H5v16h4M12 12h8M15.5 8.5L12 12l3.5 3.5" />,
  endHere: <path d="M15 4h4v16h-4M4 12h8M8.5 8.5L12 12l-3.5 3.5" />,
  link: (
    <>
      <path d="M10 13a5 5 0 007.54.54l3-3a5 5 0 00-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 00-7.54-.54l-3 3a5 5 0 007.07 7.07l1.71-1.71" />
    </>
  ),
  video: (
    <>
      <rect x="2.5" y="6" width="13.5" height="12" rx="2" />
      <path d="M16 10l5.5-3v10L16 14z" />
    </>
  ),
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  controls: (
    <>
      <path d="M4 7h4M12 7h8M4 12h10M18 12h2M4 17h6M14 17h6" />
      <circle cx="10" cy="7" r="2" />
      <circle cx="16" cy="12" r="2" />
      <circle cx="12" cy="17" r="2" />
    </>
  ),
  down: <path d="M6 9l6 6 6-6" />,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      viewBox="0 0 24 24"
      aria-hidden="true"
    >
      {SHAPES[name]}
    </svg>
  );
}

export type IconButtonProps = Omit<
  ComponentPropsWithRef<'button'>,
  'aria-label' | 'title' | 'children'
> & {
  icon: IconName;
  label: string;
  /** The key that does the same, shown to people with a mouse. */
  hint?: string;
};

export function IconButton({
  icon,
  label,
  hint,
  className,
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      type={type}
      className={className ? `icon-btn ${className}` : 'icon-btn'}
      aria-label={label}
      title={hint ? `${label} (${hint})` : label}
    >
      <Icon name={icon} />
    </button>
  );
}
