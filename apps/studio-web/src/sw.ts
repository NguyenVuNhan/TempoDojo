/// <reference lib="webworker" />
import { addPlugins, cleanupOutdatedCaches, matchPrecache, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { assetGuard, startPageGuard } from './platform/asset-guard';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Parameters<typeof precacheAndRoute>[0];
};

// Keep the existing Update/Later prompt and Workbox cache keys.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting();
});

const manifest = self.__WB_MANIFEST;
addPlugins([assetGuard, startPageGuard(manifest, self.registration.scope)]);
// Let the navigation route handle "/" as well as deep links.
precacheAndRoute(manifest, { directoryIndex: null });
cleanupOutdatedCaches();
registerRoute(new NavigationRoute(async ({ request }) => {
  // On eviction, fetch the original address to avoid the Pages index redirect.
  // Only install may write the start page into this build''s precache.
  return (await matchPrecache('/index.html')) ?? fetch(request);
}, {
  denylist: [/^\/(api|assets)\//],
}));
