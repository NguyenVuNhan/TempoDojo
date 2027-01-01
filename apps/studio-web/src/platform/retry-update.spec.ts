import { retryFailedUpdate } from './retry-update';

it('rechecks after a failed install, leaving a waiting update alone', async () => {
  vi.useFakeTimers();
  try {
    const worker = Object.assign(new EventTarget(), { state: 'installing' });
    const registration = Object.assign(new EventTarget(), {
      installing: worker, waiting: null, update: vi.fn().mockResolvedValue(undefined),
    });
    retryFailedUpdate(registration as unknown as ServiceWorkerRegistration);
    worker.state = 'redundant';
    worker.dispatchEvent(new Event('statechange'));
    expect(registration.update).not.toHaveBeenCalled();
    Object.assign(registration, { installing: null });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registration.update).toHaveBeenCalledOnce();

    const next = Object.assign(new EventTarget(), { state: 'installing' });
    Object.assign(registration, { installing: next });
    registration.dispatchEvent(new Event('updatefound'));
    next.state = 'redundant';
    next.dispatchEvent(new Event('statechange'));
    Object.assign(registration, { installing: null, waiting: worker });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(registration.update).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
