// A failed install goes straight from installing to redundant. An installed
// worker may also become redundant later, e.g. when another version replaces it.
export function retryFailedUpdate(registration: ServiceWorkerRegistration) {
  const minutes = [1, 5, 15, 60];
  let failures = 0;
  let timer: number | undefined;
  let watched: ServiceWorker | null = null;
  const watch = () => {
    const worker = registration.installing;
    if (!worker || worker === watched) return;
    window.clearTimeout(timer);
    watched = worker;
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'redundant') return;
      const delay = minutes[Math.min(failures++, minutes.length - 1)];
      timer = window.setTimeout(() => {
        if (!registration.installing && !registration.waiting) {
          // If offline, the next navigation still triggers the browser's check.
          void registration.update().catch(() => undefined);
        }
      }, delay * 60_000);
    }, { once: true });
  };
  watch();
  registration.addEventListener('updatefound', watch);
}
