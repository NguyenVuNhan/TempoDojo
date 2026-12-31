import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

export function useHold(open: ((button: HTMLButtonElement) => void) | undefined, tap: () => void) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const swallow = useRef(false);
  const release = useRef<AbortController | null>(null);
  const stop = () => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => () => {
    stop();
    release.current?.abort();
  }, []);

  // Touch release can target a newly opened choice anywhere on the page.
  const swallowRelease = () => {
    const controller = new AbortController();
    release.current = controller;
    const options = { capture: true, signal: controller.signal };
    const clear = () => {
      controller.abort();
      swallow.current = false;
    };
    document.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      clear();
    }, options);
    document.addEventListener('pointerdown', clear, options);
    document.addEventListener('pointercancel', clear, options);
    document.addEventListener('keydown', clear, options);
  };

  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (!open || event.button !== 0) return;
      // A touch also synthesizes a mouse press on release, stealing the heading's focus.
      if (event.pointerType === 'touch') event.preventDefault();
      stop();
      swallow.current = false;
      const button = event.currentTarget;
      button.setPointerCapture?.(event.pointerId);
      press.current = {
        x: event.clientX, y: event.clientY,
        timer: setTimeout(() => {
          stop();
          swallow.current = true;
          swallowRelease();
          open(button);
        }, 400),
      };
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const start = press.current;
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
        stop();
        swallow.current = true;
      }
    },
    onPointerUp: stop,
    onPointerCancel() {
      stop();
      if (open) swallow.current = true;
    },
    onContextMenu(event: MouseEvent<HTMLButtonElement>) {
      if (!open) return;
      event.preventDefault();
      stop();
      if (!swallow.current || event.button === 2) open(event.currentTarget);
    },
    onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
      swallow.current = false;
      if (open && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
        event.preventDefault();
        open(event.currentTarget);
      }
    },
    onClick() {
      if (!swallow.current) tap();
      swallow.current = false;
    },
  };
}
