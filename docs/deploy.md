# Deploying TempoDojo (studio-web)

> **Before TempoDojo is sold, shows adverts or charges for codes, ADTOF and its drum sheet drafts must go, and SongFormer must go or MuQ needs a licence. This also goes for anything
> trained from it.** See [stem/LICENCES.md](../stem/LICENCES.md).

The app is a static PWA. It needs HTTPS for install, offline use and the screen wake lock.

## Build

```bash
npm ci
npx nx build studio-web
```

Output: `apps/studio-web/dist` (contains `index.html`, `manifest.webmanifest`, `sw.js`).

## Cloudflare Pages (preferred)

1. Push the repo to GitHub.
2. In Cloudflare Pages, create a project from the repo.
   - Build command: `npx nx build studio-web`
   - Build output directory: `apps/studio-web/dist`
   - Environment: `NODE_VERSION=24`
3. SPA fallback is handled by the service worker; no redirect rules are needed for the single route.

## Vercel (alternative)

- Framework preset: Other.
- Build command: `npx nx build studio-web`; output directory: `apps/studio-web/dist`.

## Try it on a phone without deploying

`npx nx preview studio-web --host` serves the built app on your LAN, but over plain HTTP, so install and wake lock won't work; use a deploy (or an HTTPS tunnel) for the real device check.

## Install

- Android Chrome: open the URL → menu → Install app.
- iPad Safari: open the URL → Share → Add to Home Screen.

## Updates

The service worker runs in prompt mode: a new deploy shows "A new version of TempoDojo is ready." above the tab bar, only while nothing is playing. **Update** reloads into the new version; **Later** hides the bar until the next deploy. Nothing reloads by itself mid-practice.

## Offline

Verified 2026-11-19 against `vite preview` of the production build with the server stopped: the app shell, the metronome (plays), a stored Guitar Pro song (score renders and plays) and a stored PDF (renders, page turns) all open with no network. Everything in `dist` that the app loads is precached, including the alphaTab font, soundfont and workers and the pdf.js worker (`.mjs`); YouTube songs need the network.

## STEM

The folder `stem/` is a separate service that runs on a NAS and a PC, not on Cloudflare. See [its deployment guide](../stem/docs/deployment.md). A change to `stem/` alone also makes Cloudflare build TempoDojo again, which changes nothing.

The folder `functions/` is TempoDojo's way to it: Cloudflare Pages runs it for `/api/stem/`. Until it is connected, as [this guide](../stem/docs/cloudflare.md) describes, it only answers that STEM can't be reached, and the rest of the app doesn't notice. `apps/stem-gateway` is deployed by hand, not with the app.

### Try STEM on the PC

Use **trial keys only**. The local bridge uses HTTP and a `dev-stem` cookie without `Secure`. Keep the servers on this PC and never give the bridge production keys.

In `stem/`, run `npm --prefix web ci`, `npm --prefix web run build` and `uv sync --frozen --no-install-project`. Use the resulting Python environment with `PYTHONPATH=server` in each terminal. Replace `<data>` with a new empty folder and `<work>` with a separate worker folder.

```sh
STEMAPP_DATA=<data> python -m stemapp.nas new-app-key
python server/tests/run_nas.py <data> 8430 trial-code trial-worker 8431 <STEM_KEY>
```

The first command prints both trial keys. Use its `STEM_KEY` in the second command. Sign up at [localhost:8430](http://localhost:8430) with `trial-code`, then open People and make a code. In another terminal in `stem/`, start the stand-in worker. It turns every link into eight seconds of a tone without internet access or AI.

```sh
python server/tests/run_worker.py http://localhost:8430 <work> trial-worker
```

From the repository root, start the bridge with Node 24. Set `STEM_DEV_KEY` and `STEM_DEV_PASS_KEY` in its environment to the trial `STEM_KEY` and `STEM_PASS_KEY` respectively.

```sh
node apps/stem-gateway/dev/bridge.mjs
# In another terminal
npx nx serve studio-web
```

Open [localhost:4200](http://localhost:4200). Both Vite dev and preview forward `/api/stem` to the bridge on `127.0.0.1:8788`. Restart the bridge with `STEM_DEV_AWAY=1` for HTTP 502 or `STEM_DEV_SLOW=2000` to delay each audio piece by 2000 ms. Stop it to try a response that isn't JSON. Set `STEM_DEV_NAS` to change the default NAS address of `http://127.0.0.1:8431`.

For songs already split on the PC, `stem/start.ps1 -NoWorker -NoBrowser` runs the same service with `STEMAPP_DATA` at `<Data>/nas`. Use a trial copy of the data with its own keys.
