import { useLayoutEffect, type RefObject } from 'react';

/** Less than this is a browser bar that comes or goes, not a keyboard. */
const KEYBOARD_MIN = 120;

/**
 * Keeps a full-screen fixed element in the part of the screen the on-screen keyboard leaves free.
 * Phones lay the keyboard over the page without making it smaller, so the bottom would be hidden.
 */
export function useAboveKeyboard(target: RefObject<HTMLElement | null>, active: boolean): void {
  useLayoutEffect(() => {
    const view = window.visualViewport;
    if (!active || !view) return;

    const fit = () => {
      const element = target.current;
      if (!element) return;
      // Zoomed in, the visible part is small without any keyboard.
      const covered = window.innerHeight - view.height * view.scale;
      const keyboard = covered >= KEYBOARD_MIN && Math.abs(view.scale - 1) < 0.01;
      element.toggleAttribute('data-keyboard', keyboard);
      element.style.top = keyboard ? `${view.offsetTop}px` : '';
      element.style.bottom = keyboard ? 'auto' : '';
      element.style.height = keyboard ? `${view.height}px` : '';
      const field = document.activeElement;
      if (keyboard && field instanceof HTMLInputElement && element.contains(field)) {
        field.scrollIntoView?.({ block: 'nearest' });
      }
    };

    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, [active, target]);
}
