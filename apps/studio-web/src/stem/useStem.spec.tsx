import { act, renderHook, waitFor } from '@testing-library/react';
import { StemError } from '@tempodojo/stem-player';
import type { KvRepository } from '@tempodojo/storage';
import { deviceLabel } from './device-label';
import { fakeStemApi } from './test-utils';
import { useStem } from './useStem';

class MemoryKv implements KvRepository {
  rows = new Map<string, unknown>();
  set = vi.fn(async (key: string, value: unknown) => {
    this.rows.set(key, value);
  });
  async get<T = unknown>(key: string): Promise<T | undefined> {
    return this.rows.get(key) as T | undefined;
  }
}

describe('deviceLabel', () => {
  it.each([
    [
      'iPhone',
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
      5,
      false,
      'iPhone',
    ],
    [
      'iPad classic UA',
      'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15',
      5,
      false,
      'iPad',
    ],
    [
      'iPad desktop UA',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
      5,
      true,
      'iPad app',
    ],
    [
      'Android',
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0.0.0 Mobile Safari/537.36',
      5,
      false,
      'Android',
    ],
    [
      'Windows',
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
      0,
      false,
      'Windows',
    ],
    [
      'Mac',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15',
      0,
      false,
      'Mac',
    ],
    [
      'Linux browser',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36',
      0,
      true,
      'Browser app',
    ],
  ])('labels %s', (_case, userAgent, maxTouchPoints, installed, expected) => {
    expect(deviceLabel({ userAgent, maxTouchPoints }, installed)).toBe(expected);
  });
});

describe('useStem', () => {
  it('returns null without an api', () => {
    const kv = new MemoryKv();
    const { result } = renderHook(() => useStem(kv, null));
    expect(result.current).toBeNull();
  });

  it('sends no request without a stored name', async () => {
    const kv = new MemoryKv();
    const api = fakeStemApi();
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'off' }));
    expect(api.me).not.toHaveBeenCalled();
    expect(api.activate).not.toHaveBeenCalled();
    expect(api.deactivate).not.toHaveBeenCalled();
  });

  it('sends no request when stored state is signed out', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { signedOut: true });
    const api = fakeStemApi();
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'signed-out' }));
    expect(api.me).not.toHaveBeenCalled();
  });

  it('is on at once with a stored name and checks me() once in the background', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    let resolveMe!: (v: { name: string }) => void;
    api.me.mockImplementation(
      () => new Promise<{ name: string }>((r) => { resolveMe = r; }),
    );

    const { result } = renderHook(() => useStem(kv, api));
    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' }));
    expect(api.me).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveMe({ name: 'Max' });
    });
    expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('turns to signed-out on 401 from me() and stays signed-out after reload', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    api.me.mockRejectedValue(new StemError('signed-out', 'Device revoked'));

    const first = renderHook(() => useStem(kv, api));
    await waitFor(() => expect(first.result.current?.access).toEqual({ kind: 'signed-out' }));
    expect(kv.rows.get('stem')).toEqual({ signedOut: true });
    first.unmount();

    api.me.mockClear();
    const reloaded = renderHook(() => useStem(kv, api));
    await waitFor(() => expect(reloaded.result.current?.access).toEqual({ kind: 'signed-out' }));
    expect(api.me).not.toHaveBeenCalled();
  });

  it('keeps active state when me() fails with away (e.g. 502)', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    api.me.mockRejectedValue(new StemError('away', 'Bad gateway'));

    const { result } = renderHook(() => useStem(kv, api));
    await waitFor(() => expect(api.me).toHaveBeenCalledTimes(1));
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' });
    expect(kv.rows.get('stem')).toEqual({ name: 'Max' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('activates without ever writing the code to kv', async () => {
    const kv = new MemoryKv();
    const api = fakeStemApi();
    api.activate.mockResolvedValue({ name: 'Max' });
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'off' }));
    await act(async () => {
      await result.current?.activate('SECRET-CODE-99');
    });

    expect(api.activate).toHaveBeenCalledWith('SECRET-CODE-99', expect.any(String));
    expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' });
    expect(kv.rows.get('stem')).toEqual({ name: 'Max' });
    expect(JSON.stringify([...kv.rows.entries()])).not.toContain('SECRET-CODE-99');
    expect(JSON.stringify(kv.set.mock.calls)).not.toContain('SECRET-CODE-99');
  });

  it('does not write the code or change access when activate fails', async () => {
    const kv = new MemoryKv();
    const api = fakeStemApi();
    api.activate.mockRejectedValue(new StemError('refused', 'That code is not valid.'));
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'off' }));
    let caught: unknown;
    await act(async () => {
      try {
        await result.current?.activate('BAD-CODE-12');
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).toBeInstanceOf(StemError);
    expect(result.current?.access).toEqual({ kind: 'off' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('turns off after deactivate succeeds and clears kv to null', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' }));
    await act(async () => {
      await result.current?.turnOff();
    });

    expect(api.deactivate).toHaveBeenCalledTimes(1);
    expect(kv.rows.get('stem')).toBeNull();
    expect(result.current?.access).toEqual({ kind: 'off' });
  });

  it('stays active when deactivate fails', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    api.deactivate.mockRejectedValue(new StemError('away', 'Unavailable'));
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' }));
    let caught: unknown;
    await act(async () => {
      try {
        await result.current?.turnOff();
      } catch (err) {
        caught = err;
      }
    });

    expect(caught).toBeInstanceOf(StemError);
    expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' });
    expect(kv.rows.get('stem')).toEqual({ name: 'Max' });
    expect(kv.set).not.toHaveBeenCalled();
  });

  it('marks signed-out and persists it when signedOut() is called', async () => {
    const kv = new MemoryKv();
    kv.rows.set('stem', { name: 'Max' });
    const api = fakeStemApi();
    const { result } = renderHook(() => useStem(kv, api));

    await waitFor(() => expect(result.current?.access).toEqual({ kind: 'on', name: 'Max' }));
    act(() => {
      result.current?.signedOut();
    });

    expect(result.current?.access).toEqual({ kind: 'signed-out' });
    expect(kv.rows.get('stem')).toEqual({ signedOut: true });
  });
});
