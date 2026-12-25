# STEM stage 3: the link through Cloudflare

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Tasks marked **Gemini** go through the `gemini-execution` skill; the planner does the others and reviews all of them.

**Goal:** `https://<TempoDojo>/api/stem/…` reaches the app API on the Synology, for devices with a valid pass only, without an open port or a domain.

**Architecture:** A one-line Pages Function hands requests to a Worker, `stem-gateway`, that has no public address. The Worker checks route, origin and pass, and calls the NAS through Workers VPC and a tunnel. On the NAS, `cloudflared` can reach only Nginx's app port, which leads to the running slot's port 8422.

**Tech Stack:** TypeScript with WebCrypto, Vitest, Cloudflare Workers, Pages Functions, Workers VPC (beta), `cloudflared`, Nginx, Docker Compose, Python 3.12 and 3.8 (updater).

**Spec:** `docs/superpowers/specs/2026-12-25-stem-youtube-songs-design.md`

## Global Constraints

- Nothing on the NAS is reachable without the tunnel; no router port is opened.
- The tunnel must not reach the admin site, admin API, worker API or `/internal`.
- Secrets live only in Cloudflare (`STEM_KEY`, `STEM_PASS_KEY`), the NAS database, and one root-only token file on the NAS. Never in the repository, a log or an answer.
- The browser never sees the pass: it is in the cookie `__Host-stem`, `HttpOnly; Secure; SameSite=Strict; Path=/`, for 400 days.
- When STEM can't be reached, the answer is 502 `{"detail": "STEM can't be reached right now."}`. TempoDojo keeps working without it.
- Nothing is cached by Cloudflare or the service worker.
- `cloudflared` 2025.7.0 or later, over QUIC, with outgoing UDP 7844.
- No new packages in the root lock file: Cloudflare installs them for every TempoDojo build. Wrangler runs through `npx` with a pinned version.

## Review Focus

1. A song piece that arrives slowly, or a phone that leaves halfway: no hanging request, no cut-off piece taken for a whole one. (Tasks 1, 3)
2. The Synology is off, or restarting for an update: a quick, plain answer, and the sign-in on the device survives. (Task 3)
3. The key on one side is out of date: devices must not be signed out because of it. (Task 3)
4. Preview deployments of TempoDojo have no link to STEM: they answer "can't be reached" instead of failing. (Task 4)
5. An update of the NAS while a friend's phone loads a song. (Task 2)

## Not known until tried

Cloudflare's documentation doesn't say whether Workers VPC streams bodies, whether the Free plan wants a payment method for a tunnel, or whether calls through a service binding count twice towards 100,000 requests a day. Task 1 answers these.

---

### Task 1: Prove it with a throwaway tunnel (with the user)

- [ ] **Step 1 (user):** Sign in with `npx wrangler login`, and create a tunnel named `stem-trial` in the Cloudflare dashboard. If it asks for a payment method, stop and decide together.
- [ ] **Step 2:** On this PC, run the NAS service with one split song and `cloudflared` with that tunnel. Create a VPC service for `127.0.0.1` and the app port. Call it from a throwaway Worker with `wrangler dev`, whose binding is remote, so nothing public is deployed.
- [ ] **Step 3:** Measure and write down: one piece whole and byte for byte; 300 pieces, 6 at a time; the time to the first byte; what happens when `cloudflared` stops and when the NAS service stops; whether the request count in the dashboard doubles.
- [ ] **Step 4:** Decide. Good enough: every piece arrives whole, and 300 pieces take less than half the song's length. Otherwise use the fallback in the spec, a cheap domain with Access, which changes only how the Worker calls the NAS.
- [ ] **Step 5:** Remove the trial tunnel, service and Worker. Record the numbers in the spec.

### Task 2: Get the NAS side ready (planner)

**Files:** Modify `stem/server/stemapp/nas/routes_app.py`, `app.py`, `entries.py`, `library.py`; tests beside them.

**Produces:** `create_app_api(…, busy: Busy)` where `Busy` counts running requests and is shared with the admin app; `/internal/requests` returns the total of both ports.

- [ ] **Step 1: Tests first.**
  - while a piece is being sent on the app port, `/internal/requests` is 1, and 0 after the phone leaves halfway.
  - `activate` without a valid address in `X-Stem-Client` is refused with 400, and doesn't count as a guess for anyone.
  - removing the last entry of a sound-only song that is still waiting deletes the song; not when someone else has it, not once it is being split, not when the owner added it. After adding and removing ten links, no song waits.
  - an own entry called "YouTube video" gets its name when the link is added again.
  - deleting a failed split while someone adds it again makes a new one instead of an error.
- [ ] **Step 2:** Run them. Expected: fail. Implement. Run `server/tests/nas`. Expected: pass.
- [ ] **Step 3:** Commit `fix: updates wait for the app port, and unwanted songs aren't split`.

### Task 3: The gateway (planner: security)

**Files:** Create `apps/stem-gateway/src/gateway.ts`, `src/gateway.spec.ts`, `wrangler.jsonc`, `package.json`, `tsconfig*.json`, `vitest.config.mts`, `eslint.config.mjs`.

**Produces:** a Worker with

```ts
interface Env { NAS: { fetch(input: string, init?: RequestInit): Promise<Response> }; STEM_KEY: string; STEM_PASS_KEY: string }
export default { fetch(request: Request, env: Env): Promise<Response> }
```

`wrangler.jsonc`: name `stem-gateway`, `workers_dev: false`, `preview_urls: false`, no routes, `vpc_services` binding `NAS`. The service id is not secret and is filled in at Task 6.

Rules, in this order:
1. Only the eight routes of the app API, matched by method and exact pattern, mapped from `/api/stem/…` to `/app/v1/…`. Anything else: 404.
2. `POST` and `DELETE` need an `Origin` equal to the request's own origin; `GET` is refused when `Sec-Fetch-Site` is `cross-site`. Otherwise 403.
3. Bodies over 16,000 bytes: 413.
4. Except for `activate`: the cookie's pass must carry a valid HMAC-SHA256 made with `STEM_PASS_KEY`, compared in constant time. Otherwise 401 "This device is no longer active.", without calling the NAS.
5. To the NAS go only: method, path, body, `Content-Type`, `X-Stem-Key`, `X-Stem-Client` (from the function, Task 4) and the pass as `Authorization`. No cookies and no other headers.
6. From the NAS come only: status, body as a stream, `Content-Type`, `Content-Length`, `Retry-After`, plus `Cache-Control: no-store`.
7. `activate`: the pass moves from the answer into the cookie; the page gets `{name}`.
8. `deactivate` always clears the cookie, also when the NAS is off.
9. A 401 "This device is no longer active." from the NAS clears the cookie. A 401 "Wrong key." becomes the 502 answer and leaves the cookie alone.
10. No answer within 20 s, or an error from the binding: the 502 answer. The time limit ends when the answer starts, so a slow phone isn't cut off.

- [ ] **Step 1:** Write one test per rule, with a fake `NAS` that records what it was sent. Build the signature test from a pass made by `passes.py`, so both sides are proven to agree. Also: a secret never appears in any answer or in `console` output, for every route and failure.
- [ ] **Step 2:** Run `npx nx test stem-gateway`. Expected: fail. Implement in under about 150 lines. Run again with `lint` and `typecheck`. Expected: pass.
- [ ] **Step 3:** Commit `feat: a gateway between TempoDojo and STEM`.

### Task 4: The way in from TempoDojo (Gemini)

**Files:** Create `functions/api/stem/[[path]].ts`, `apps/stem-gateway/src/pages-function.spec.ts`. The planner changes `apps/studio-web/vite.config.mts`.

**Produces:** `onRequest({ request, env: { STEM? } })`: passes the request to `env.STEM.fetch` with `X-Stem-Client` set from `CF-Connecting-IP`, replacing whatever the browser sent. Without the binding: the 502 answer.

- [ ] **Step 1:** Tests: the header is replaced and never doubled; method, body and cookie pass through; the answer is returned untouched; no binding gives 502 as JSON.
- [ ] **Step 2:** Run, implement, run again. Expected: fail, then pass.
- [ ] **Step 3 (planner):** The service worker's page fallback gets `navigateFallbackDenylist: [/^\/api\//]`. Check in the built `sw.js`.
- [ ] **Step 4:** Commit `feat: /api/stem on TempoDojo`.

### Task 5: The tunnel on the Synology (planner)

**Files:** Modify `stem/deploy/compose.yaml`, `deploy/nginx/nginx.conf`, `deploy/dsm/proxy.py`, `deploy/dsm/settings.example.env`; test `deploy/tests/test_proxy.py`, `test_reconcile.py`.

- `stem-tunnel`: `cloudflared` pinned by digest, read-only, no capabilities, token from a file named by `STEMAPP_TUNNEL_TOKEN_FILE`. It shares a new internal network with Nginx only.
- Nginx gets `listen 8422`, only for the tunnel's network, passing `/app/v1/` to the running slot's 8422 and answering 404 to anything else. The tunnel's network joins `$inside`, so port 8420 refuses it.
- `proxy.bootstrap()` starts the tunnel when the token file is set, and an update never restarts it.
- Only this set-up supports the tunnel, not the one by hand in `deploy/nas`.

- [ ] **Step 1: Tests first**, with a plain container in the tunnel's place: it gets `/app/v1/me` (401 "Wrong key."), and 403 or 404 for the admin site, `/api`, `/worker` and `/internal`; it can't reach a slot directly; a piece that is downloading during a switch arrives whole; without a token nothing extra starts.
- [ ] **Step 2:** Run the Docker tests. Expected: fail. Implement. Run all deployment tests. Expected: pass.
- [ ] **Step 3:** Commit `feat: a tunnel that reaches only the app port`.

### Task 6: Guides, then going live (with the user)

**Files:** Create `stem/docs/cloudflare.md`; modify `docs/deploy.md`, `stem/docs/deployment.md`, `apps/studio-web/PRODUCT.md`.

- [ ] **Step 1:** Write the guide: tunnel, token file, VPC service, `new-app-key`, the two secrets, deploying the Worker, the binding on the Pages project for production only, changing a key, and undoing everything. State the limits: beta, 100,000 requests a day, and what is stored where.
- [ ] **Step 2:** Update the product notes: STEM is the one optional exception to "no accounts, no backend", and says what it records.
- [ ] **Step 3:** Run every test of the repository, then the whole-branch review.
- [ ] **Step 4 (user, later):** Set up the Synology and PC with `stem/docs/deployment.md`. Needs the package permissions on GitHub.
- [ ] **Step 5 (with the user):** Follow the guide. Then from a phone on mobile data: activate, add a song, load it; switch the person off and see it stop; stop the tunnel and see the plain answer.
