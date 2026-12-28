import { act, fireEvent, renderHook } from '@testing-library/react';
import { useFillScreen, type UseFillScreenOptions } from './useFillScreen';

interface MockEnv {
  requestFullscreen: ReturnType<typeof vi.fn>;
  exitFullscreen: ReturnType<typeof vi.fn>;
  lock: ReturnType<typeof vi.fn>;
  unlock: ReturnType<typeof vi.fn>;
  orientationListeners: Map<string, Set<EventListener>>;
  setSize: (w: number, h: number) => void;
  setFullscreenElement: (el: Element | null) => void;
  emitOrientationChange: () => void;
  restore: () => void;
}

function setupEnv(opts: {
  width?: number;
  height?: number;
  hasFullscreen?: boolean;
  hasOrientation?: boolean;
  requestImpl?: () => Promise<void>;
  lockImpl?: (o: string) => Promise<void>;
  exitImpl?: () => Promise<void>;
  unlockImpl?: () => void;
} = {}): MockEnv {
  const {
    width = 390,
    height = 844,
    hasFullscreen = true,
    hasOrientation = true,
  } = opts;

  let fsEl: Element | null = null;
  const orientationListeners = new Map<string, Set<EventListener>>();

  const origInnerWidth = Object.getOwnPropertyDescriptor(window, 'innerWidth');
  const origInnerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight');
  const origRequestFullscreen = Object.getOwnPropertyDescriptor(document.documentElement, 'requestFullscreen');
  const origExitFullscreen = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');
  const origFullscreenElement = Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
  const origScreen = Object.getOwnPropertyDescriptor(window, 'screen');

  const setSize = (w: number, h: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
  };
  setSize(width, height);

  const setFullscreenElement = (el: Element | null) => {
    fsEl = el;
  };

  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => fsEl,
  });

  const requestFullscreen = vi.fn(
    opts.requestImpl ??
      (async () => {
        fsEl = document.documentElement;
      }),
  );
  const exitFullscreen = vi.fn(
    opts.exitImpl ??
      (async () => {
        fsEl = null;
      }),
  );

  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: hasFullscreen ? requestFullscreen : undefined,
  });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    value: hasFullscreen ? exitFullscreen : undefined,
  });

  const lock = vi.fn(opts.lockImpl ?? (async () => undefined));
  const unlock = vi.fn(opts.unlockImpl ?? (() => undefined));

  const orientation = hasOrientation
    ? {
        lock,
        unlock,
        addEventListener: (type: string, fn: EventListener) => {
          const set = orientationListeners.get(type) ?? new Set<EventListener>();
          set.add(fn);
          orientationListeners.set(type, set);
        },
        removeEventListener: (type: string, fn: EventListener) => {
          orientationListeners.get(type)?.delete(fn);
        },
      }
    : undefined;

  Object.defineProperty(window, 'screen', {
    configurable: true,
    value: { orientation },
  });

  const emitOrientationChange = () => {
    const evt = new Event('change');
    orientationListeners.get('change')?.forEach((fn) => fn(evt));
  };

  const restore = () => {
    if (origInnerWidth) Object.defineProperty(window, 'innerWidth', origInnerWidth);
    if (origInnerHeight) Object.defineProperty(window, 'innerHeight', origInnerHeight);
    if (origRequestFullscreen) Object.defineProperty(document.documentElement, 'requestFullscreen', origRequestFullscreen);
    else delete (document.documentElement as { requestFullscreen?: unknown }).requestFullscreen;
    if (origExitFullscreen) Object.defineProperty(document, 'exitFullscreen', origExitFullscreen);
    else delete (document as { exitFullscreen?: unknown }).exitFullscreen;
    if (origFullscreenElement) Object.defineProperty(document, 'fullscreenElement', origFullscreenElement);
    else delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    if (origScreen) Object.defineProperty(window, 'screen', origScreen);
  };

  return {
    requestFullscreen,
    exitFullscreen,
    lock,
    unlock,
    orientationListeners,
    setSize,
    setFullscreenElement,
    emitOrientationChange,
    restore,
  };
}

describe('useFillScreen', () => {
  let env: MockEnv | null = null;

  afterEach(() => {
    env?.restore();
    env = null;
  });

  it('requests browser fullscreen first and then locks orientation to landscape', async () => {
    const order: string[] = [];
    let resolveFs!: () => void;
    env = setupEnv({
      requestImpl: () =>
        new Promise<void>((resolve) => {
          order.push('requestFullscreen');
          resolveFs = () => {
            env?.setFullscreenElement(document.documentElement);
            resolve();
          };
        }),
      lockImpl: async (o: string) => {
        order.push(`lock:${o}`);
      },
    });

    const { result } = renderHook(() => useFillScreen({ enabled: true }));
    expect(result.current.active).toBe(false);
    expect(result.current.turned).toBe(false);

    act(() => result.current.enter());
    expect(result.current.active).toBe(true);
    expect(result.current.turned).toBe(true);
    expect(order).toEqual(['requestFullscreen']);
    expect(env.lock).not.toHaveBeenCalled();

    await act(async () => {
      resolveFs();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(order).toEqual(['requestFullscreen', 'lock:landscape']);
  });

  it('silently tolerates missing fullscreen and orientation APIs', async () => {
    env = setupEnv({ hasFullscreen: false, hasOrientation: false, width: 390, height: 844 });
    const { result } = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
    });

    expect(result.current.active).toBe(true);
    expect(result.current.turned).toBe(true);

    act(() => result.current.exit());
    expect(result.current.active).toBe(false);
    expect(result.current.turned).toBe(false);
  });

  it('silently tolerates refused fullscreen and orientation lock promises', async () => {
    env = setupEnv({
      width: 390,
      height: 844,
      requestImpl: () => Promise.reject(new Error('not allowed')),
      lockImpl: () => Promise.reject(new Error('unsupported')),
    });

    const { result } = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(env.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(env.lock).toHaveBeenCalledWith('landscape');
    expect(result.current.active).toBe(true);
    expect(result.current.turned).toBe(true);
  });

  it('tracks turned state when portrait vs landscape and clears it when the phone rotates', async () => {
    env = setupEnv({ width: 390, height: 844 });
    const { result } = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
    });
    expect(result.current.turned).toBe(true);

    // Phone itself turns sideways: CSS turn goes away.
    act(() => {
      env?.setSize(844, 390);
      fireEvent(window, new Event('resize'));
    });
    expect(result.current.active).toBe(true);
    expect(result.current.turned).toBe(false);

    // Phone turns upright again via screen.orientation change: CSS turn comes back.
    act(() => {
      env?.setSize(390, 844);
      env?.emitOrientationChange();
    });
    expect(result.current.turned).toBe(true);

    // Landscape from the start: never turned.
    act(() => result.current.exit());
    act(() => env?.setSize(844, 390));
    await act(async () => {
      result.current.enter();
      await Promise.resolve();
    });
    expect(result.current.active).toBe(true);
    expect(result.current.turned).toBe(false);
  });

  it('undoes fullscreen and orientation lock on explicit exit', async () => {
    env = setupEnv();
    const { result } = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => result.current.exit());
    expect(result.current.active).toBe(false);
    expect(result.current.turned).toBe(false);
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('exits on Escape only when no sheet or modal dialog is open', async () => {
    env = setupEnv();
    const { result, rerender } = renderHook((props: UseFillScreenOptions) => useFillScreen(props), {
      initialProps: { enabled: true, sheetOpen: false },
    });

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });

    rerender({ enabled: true, sheetOpen: true });
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(result.current.active).toBe(true);
    expect(env.exitFullscreen).not.toHaveBeenCalled();

    rerender({ enabled: true, sheetOpen: false });
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(result.current.active).toBe(false);
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('leaves fullscreen and unlocks orientation when the system exits fullscreen', async () => {
    env = setupEnv();
    const { result } = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.active).toBe(true);

    // System back leaves browser fullscreen.
    act(() => {
      env?.setFullscreenElement(null);
      fireEvent(document, new Event('fullscreenchange'));
    });

    expect(result.current.active).toBe(false);
    expect(result.current.turned).toBe(false);
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).not.toHaveBeenCalled();
  });

  it('undoes fullscreen and orientation lock on pagehide and unmount', async () => {
    env = setupEnv();
    const first = renderHook(() => useFillScreen({ enabled: true }));

    await act(async () => {
      first.result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      fireEvent(window, new Event('pagehide'));
    });
    expect(first.result.current.active).toBe(false);
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
    first.unmount();

    env.unlock.mockClear();
    env.exitFullscreen.mockClear();

    const second = renderHook(() => useFillScreen({ enabled: true }));
    await act(async () => {
      second.result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });

    second.unmount();
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('does not enter when disabled and exits if disabled while active', async () => {
    env = setupEnv();
    const { result, rerender } = renderHook((props: UseFillScreenOptions) => useFillScreen(props), {
      initialProps: { enabled: false },
    });

    act(() => result.current.enter());
    expect(result.current.active).toBe(false);
    expect(env.requestFullscreen).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await act(async () => {
      result.current.enter();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.active).toBe(true);

    rerender({ enabled: false });
    expect(result.current.active).toBe(false);
    expect(env.unlock).toHaveBeenCalledTimes(1);
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
  });

  it('undoes fullscreen if exited before requestFullscreen resolves', async () => {
    let resolveFs!: () => void;
    env = setupEnv({
      requestImpl: () =>
        new Promise<void>((resolve) => {
          resolveFs = () => {
            env?.setFullscreenElement(document.documentElement);
            resolve();
          };
        }),
    });

    const { result } = renderHook(() => useFillScreen({ enabled: true }));
    act(() => result.current.enter());
    act(() => result.current.exit());

    await act(async () => {
      resolveFs();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.active).toBe(false);
    expect(env.lock).not.toHaveBeenCalled();
    expect(env.exitFullscreen).toHaveBeenCalledTimes(1);
  });
});
