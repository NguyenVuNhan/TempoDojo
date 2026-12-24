export interface ClickHit {
  key: string;
  label: string;
  left: number;
  width: number;
  expanded?: boolean;
  onPress: () => void;
}

/** Row of transparent hit buttons laid over a staff line, with roving tabindex and arrow-key movement. */
export function ClickHits({
  items,
  tabStop,
  onTabStop,
}: {
  items: ClickHit[];
  tabStop: string;
  onTabStop: (key: string) => void;
}) {
  return (
    <>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="click-hit"
          data-hit={item.key}
          aria-label={item.label}
          aria-expanded={item.expanded}
          tabIndex={item.key === tabStop ? 0 : -1}
          style={{ left: item.left, width: item.width }}
          onClick={() => {
            onTabStop(item.key);
            item.onPress();
          }}
          onKeyUp={(e) => {
            if (e.key === ' ') e.preventDefault();
          }}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const container = e.currentTarget.closest('[data-hits]');
            const hits = container ? Array.from(container.querySelectorAll<HTMLButtonElement>('.click-hit')) : [];
            const idx = hits.indexOf(e.currentTarget);
            const next = idx >= 0 ? hits[idx + (e.key === 'ArrowRight' ? 1 : -1)] : undefined;
            if (!next) return;
            next.focus();
            const nextKey = next.dataset.hit;
            if (nextKey !== undefined) onTabStop(nextKey);
          }}
        />
      ))}
    </>
  );
}
