import { retryFailedUpdate } from './retry-update';

it('backs off repeated failures up to an hour and starts fresh on reopen', async () => {
  vi.useFakeTimers();
  try {
    for (const minutes of [[1, 5, 15, 60, 60], [1]]) {
      const registration = Object.assign(new EventTarget(), {
        installing: null, waiting: null, update: vi.fn().mockResolvedValue(undefined),
      });
      retryFailedUpdate(registration as unknown as ServiceWorkerRegistration);
      for (const delay of minutes) {
        const worker = Object.assign(new EventTarget(), { state: 'installing' });
        Object.assign(registration, { installing: worker });
        registration.dispatchEvent(new Event('updatefound'));
        registration.installing = null;
        worker.state = 'redundant';
        worker.dispatchEvent(new Event('statechange'));
        await vi.advanceTimersByTimeAsync(delay * 60_000 - 1);
        expect(registration.update).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(registration.update).toHaveBeenCalledOnce();
        registration.update.mockClear();
      }
    }
  } finally {
    vi.useRealTimers();
  }
});
