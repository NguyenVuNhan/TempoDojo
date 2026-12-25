// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Me } from './session';

const mockAccounts = vi.hoisted(() => ({
  me: vi.fn<() => Promise<{ me: Me | null; needsSetup: boolean }>>(),
  signOut: vi.fn<() => Promise<void>>(),
}));

vi.mock('./accounts', () => ({ accounts: mockAccounts }));

import { onSignedOut, reportSignedOut, useSession } from './session';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('onSignedOut and reportSignedOut', () => {
  test('notifies subscribed listeners until unsubscribed', () => {
    const first = vi.fn();
    const second = vi.fn();
    const unsubFirst = onSignedOut(first);
    const unsubSecond = onSignedOut(second);

    reportSignedOut();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    unsubFirst();
    reportSignedOut();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);

    unsubSecond();
  });
});

describe('useSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  test('loads session state from accounts.me() on mount', async () => {
    const pending = deferred<{ me: Me | null; needsSetup: boolean }>();
    mockAccounts.me.mockReturnValue(pending.promise);

    const { result } = renderHook(() => useSession());
    expect(mockAccounts.me).toHaveBeenCalledTimes(1);
    expect(result.current.loading).toBe(true);
    expect(result.current.me).toBeNull();
    expect(result.current.needsSetup).toBe(false);
    expect(result.current.error).toBeNull();
    expect(result.current.expired).toBe(false);

    await act(async () => {
      pending.resolve({ me: null, needsSetup: true });
      await pending.promise;
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.me).toBeNull();
    expect(result.current.needsSetup).toBe(true);
    expect(result.current.error).toBeNull();
  });

  test('sets error and stops loading when accounts.me() fails', async () => {
    mockAccounts.me.mockRejectedValue(new Error("Can't reach the app. Check your connection."));

    const { result } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.me).toBeNull();
    expect(result.current.error).toBe("Can't reach the app. Check your connection.");
  });

  test('reportSignedOut while signed in sets expired but keeps me; signedIn clears expired', async () => {
    const me = { name: 'Alice', owner: true };
    mockAccounts.me.mockResolvedValue({ me, needsSetup: false });

    const { result } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.me).toEqual(me));

    act(() => {
      reportSignedOut();
    });
    expect(result.current.expired).toBe(true);
    expect(result.current.me).toEqual(me);

    const renewed = { name: 'Alice', owner: true };
    act(() => {
      result.current.signedIn(renewed);
    });
    expect(result.current.expired).toBe(false);
    expect(result.current.me).toEqual(renewed);
  });

  test('reportSignedOut while signed out does not set expired', async () => {
    mockAccounts.me.mockResolvedValue({ me: null, needsSetup: false });

    const { result } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => {
      reportSignedOut();
    });
    expect(result.current.me).toBeNull();
    expect(result.current.expired).toBe(false);
  });

  test('signOut calls accounts.signOut() and then clears me', async () => {
    const me = { name: 'Bob', owner: false };
    mockAccounts.me.mockResolvedValue({ me, needsSetup: false });
    const pending = deferred<void>();
    mockAccounts.signOut.mockReturnValue(pending.promise);

    const { result } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.me).toEqual(me));

    let signOutPromise!: Promise<void>;
    act(() => {
      signOutPromise = result.current.signOut();
    });
    expect(mockAccounts.signOut).toHaveBeenCalledTimes(1);
    expect(result.current.me).toEqual(me);

    await act(async () => {
      pending.resolve(undefined);
      await signOutPromise;
    });
    expect(result.current.me).toBeNull();
    expect(result.current.expired).toBe(false);
  });

  test('signedIn sets me after starting signed out with needsSetup', async () => {
    mockAccounts.me.mockResolvedValue({ me: null, needsSetup: true });

    const { result } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.needsSetup).toBe(true));

    const owner = { name: 'Owner', owner: true };
    act(() => {
      result.current.signedIn(owner);
    });
    expect(result.current.me).toEqual(owner);
    expect(result.current.needsSetup).toBe(false);
    expect(result.current.expired).toBe(false);
  });

  test('unsubscribes from onSignedOut on unmount', async () => {
    const me = { name: 'Alice', owner: true };
    mockAccounts.me.mockResolvedValue({ me, needsSetup: false });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { result, unmount } = renderHook(() => useSession());
    await waitFor(() => expect(result.current.me).toEqual(me));

    unmount();
    act(() => {
      reportSignedOut();
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
