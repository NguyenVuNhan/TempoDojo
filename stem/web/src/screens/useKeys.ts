import { useEffect, useRef } from 'react';

export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  if (target.tagName === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button';
  }
  return false;
}

type KeyAction = 'space' | 'i' | 'o' | 'l' | 't' | 'zoomIn' | 'zoomOut' | 'home' | 'undo';

export function useKeys(keys: Partial<Record<KeyAction, () => void>>): void {
  const latest = useRef(keys);
  latest.current = keys;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextField(event.target)) return;

      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;

      if (mod || event.altKey) {
        if (mod && !event.altKey && !event.shiftKey && !event.repeat && key === 'z') {
          const undo = latest.current.undo;
          if (undo) {
            event.preventDefault();
            undo();
          }
        }
        return;
      }

      let action: KeyAction | undefined;
      if (event.key === '=' || event.key === '+') {
        action = 'zoomIn';
      } else if (event.key === '-') {
        action = 'zoomOut';
      } else if (!event.repeat) {
        if (event.code === 'Space' || event.key === ' ') {
          if (!event.shiftKey) action = 'space';
        } else if (key === 'i' || key === 'o' || key === 'l' || key === 't' || key === 'home') {
          action = key;
        }
      }

      // On a slider, Home goes to its lowest value.
      if (action === 'home' && event.target instanceof HTMLInputElement) return;

      const handler = action ? latest.current[action] : undefined;
      if (handler) {
        event.preventDefault();
        handler();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
