import { useEffect, useRef } from 'react';

export interface KeyboardTransportHandlers {
  toggle: () => void;
  nudge: (delta: number) => void;
  nudgeBig?: (direction: 1 | -1) => void;
  /** T key: tap tempo. */
  tap?: () => void;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target.isContentEditable ||
    target.contentEditable === 'true' ||
    target.contentEditable === ''
  ) {
    return true;
  }
  const tagName = target.tagName.toUpperCase();
  return tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT';
}

/** The focused control was reached with the keyboard, so Space is meant for it. After a click or a tap it is not. */
let byKeyboard = false;
/** Marks the focused control as keyboard-reached (e.g. vertical arrows inside a section list). */
export function markKeyboardFocus(): void {
  byKeyboard = true;
}
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => (byKeyboard = false), true);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') byKeyboard = true;
  }, true);
}

const isButton = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('button, a[href], summary') !== null;

/**
 * Binds global keyboard shortcuts for transport play/pause (Space), tap tempo (T) and tempo nudging,
 * ignoring key repeats and events originating from editable elements. Space presses a button reached by keyboard.
 */
export function useKeyboardTransport(handlers: KeyboardTransportHandlers): void {
  const handlersRef = useRef(handlers);

  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    let spent = false;
    const onKeyDown = (e: KeyboardEvent) => {
      // An open sheet has the keyboard: nothing may start or change tempo behind it.
      if (e.repeat || isEditableTarget(e.target) || document.querySelector('[aria-modal="true"]')) {
        return;
      }

      switch (e.key) {
        case ' ':
          if (e.shiftKey) return;
          if (byKeyboard && isButton(e.target)) return;
          e.preventDefault();
          spent = true;
          handlersRef.current.toggle();
          break;
        // Bluetooth pedals send these, so they work from anywhere. Shift+PageUp/PageDown belongs to loop brackets.
        case 'PageDown':
        case 'PageUp':
          if (e.shiftKey) return;
          e.preventDefault();
          handlersRef.current.toggle();
          break;
        case 't':
        case 'T':
          if (e.ctrlKey || e.metaKey || e.altKey || !handlersRef.current.tap) return;
          e.preventDefault();
          handlersRef.current.tap();
          break;
        case 'ArrowUp':
          e.preventDefault();
          if (e.shiftKey && handlersRef.current.nudgeBig) {
            handlersRef.current.nudgeBig(1);
          } else {
            handlersRef.current.nudge(1);
          }
          break;
        case 'ArrowDown':
          e.preventDefault();
          if (e.shiftKey && handlersRef.current.nudgeBig) {
            handlersRef.current.nudgeBig(-1);
          } else {
            handlersRef.current.nudge(-1);
          }
          break;
      }
    };

    // Browsers press a focused button when Space comes up; not if it has already started or stopped the music.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== ' ' || !spent) return;
      spent = false;
      e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
