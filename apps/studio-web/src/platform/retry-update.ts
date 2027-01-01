// A failed install goes straight from installing to redundant. An installed
// worker may also become redundant later, e.g. when another version replaces it.
export function retryFailedUpdate(registration: ServiceWorkerRegistration) {
  let watched: ServiceWorker | null = null;
  const watch = () => {
    const worker = registration.installing;
    if (!worker || worker === watched) return;
    watched = worker;
    worker.addEventListener('statechange', () => {
      if (worker.state !== 'redundant') return;
      window.setTimeout(() => {
        if (!registration.installing && !registration.waiting) {
          // If offline, the next navigation still triggers the browser's check.
          void registration.update().catch(() => undefined);
        }
      }, 60_000);
    }, { once: true });
  };
  watch();
  registration.addEventListener('updatefound', watch);
}
