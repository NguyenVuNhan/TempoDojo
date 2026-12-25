# Docker Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship every passing main build automatically while preserving practice sessions, uploads and work in progress.

**Architecture:** GitHub Actions publishes a matched private image and worker bundle. DSM checks every five minutes and gracefully switches Nginx to a healthy slot. A Windows launcher checks on the same interval and changes versions between songs.

**Tech Stack:** Python 3.12, uv, FastAPI, SQLite, React/Vite, Docker Compose, Nginx, GitHub Actions, GHCR, DSM Task Scheduler, Windows Task Scheduler, PowerShell 7, pytest and Playwright.

**Spec:** [Approved deployment design](../specs/2026-12-24-docker-deployment-design.md) and [NAS service and PC worker](../specs/2026-12-24-nas-and-worker-design.md).

## Global Constraints

- This replaces [NAS plan task 14](2026-12-24-nas-and-worker.md). Complete its tasks 1–13 first, including network and device trials. The current Windows-only checkout lacks the NAS package and worker extra. Check those prerequisites before interpreting test failures. Continue to parent task 15 after task 9. Combine task 10 with parent task 16.
- Use disposable data, generated audio, a fake GPU and local release fixtures until manual trials. Preserve parent constraints for real devices, publishing and credentials. No public deployment endpoint. Keep production activation separate from merging the workflow.
- Run from the repository root with the parent worker environment synced. Prefix commands with `rtk` per repository instructions. Use Linux Docker for container tests and native Windows for launcher tests. Each test file below belongs to the task naming it. Red means the specified behavior is missing, never a missing prerequisite.
- Implementation choices here include a Python standard-library controller on the DSM host, a stable Python launcher on Windows and a 60-second observation window. Verify DSM host Python 3.10+, Docker Compose and scheduled account access during parent task 4. If host Python is unavailable, run the same controller via a locally installed interpreter before enabling scheduled tasks. Never mount the Docker socket in a container.

## Review Focus

1. Older builds completing late cannot downgrade either host (1, 8).
2. A standby cannot expire or duplicate an active job (2).
3. A power cut after switching routes cannot promote an unverified slot (5).
4. A dropped final upload acknowledgment cannot cause another GPU split (6).
5. A rollback still raises exactly one failure email despite repeated polls (7).

## File structure and order

- `deploy/release.py` owns artifact metadata and selection for both machines. `deploy/package.py` builds the Windows bundle. The workflow owns publication.
- `server/stemapp/nas/` owns application readiness, compatibility and coordination. `deploy/nginx/` owns routing. `deploy/dsm/` owns host state and Docker commands.
- `server/stemapp/worker/` owns job completion. `deploy/windows/` owns staging, recovery and the long-lived launcher. Host tools live outside versioned payloads.
- Follow 1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10. Each task lists changes relative to the parent plan. Tests under `deploy/tests/` use the same release fixtures and temporary directories.

## Implementation tasks

### Task 1 · Define a matched release

**Files** Create `deploy/release.py`, `deploy/package.py` and `deploy/tests/fixtures/release.json`. Test in `deploy/tests/test_release.py`.

**Interfaces** `select(releases: list[dict], installed: int) -> Release | None`, `verify(path: Path, sha256: str) -> None`. Release fields are integer `build`, `commit`, `image` pinned by digest, `bundle`, `sha256`, inclusive integer pairs `protocol` and `schema`, and integer `target_schema`.

- [ ] Write failing tests for builds 12, 10 and draft 13 selecting 12, rerunning 10 after installing 12 returning None, missing assets, foreign registry, altered ZIP and path traversal.
- [ ] Run `uv run pytest deploy/tests/test_release.py -q` and confirm failure on the missing behavior.
- [ ] Validate private repository identity, main release tag `main-<build>`, digest syntax, ranges and complete asset list. Compare workflow run numbers numerically across all pages. Reject conflicting identities for one build.
- [ ] Package tracked worker and shared sources, package metadata, lockfile and required project files from an explicit allowlist. Exclude credentials, environments, library and model files. Verify bytes before safe extraction.
- [ ] Round-trip the fixture through both host readers using the same manifest format. Reject a valid bundle paired with a different commit.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: define paired deployment releases`.

### Task 2 · Make two NAS instances safe

**Files** Modify `server/stemapp/nas/{app,db,queue,library,routes_worker}.py`. Create `server/stemapp/nas/deployment.py`. Test in `deploy/tests/test_overlap.py`.

**Interfaces** `python -m stemapp.nas.deployment migrate` owns transactional expansion. `GET /api/health` returns `ok`. Private `GET /internal/ready` returns `{build, schema, protocol, coordinator}` or 503. Authenticated `GET /worker/version` returns supported protocol bounds.

- [ ] Write failing tests for standby startup leaving jobs untouched, simultaneous lease acquisition yielding one coordinator, concurrent finalization, migration rollback, an older active job and incompatible schemas.
- [ ] Run `uv run pytest deploy/tests/test_overlap.py -q` and confirm failure on the missing behavior.
- [ ] Move schema changes out of startup. Back up via SQLite backup API before expansion. Reject unsupported or destructive transitions before writes. Prove both versions can read and write the expanded schema.
- [ ] Gate recovery, cleanup, backups and queue expiry on a slot designation file plus exclusive Linux flock on shared local storage. Release only after background work stops. Standby remains able to serve requests.
- [ ] Make job transitions conditional on the active lease in short transactions. Publish verified files atomically from unique staging paths. Make repeated finish requests return the original outcome for the same completed job.
- [ ] Implement readiness against storage, database and web assets without mutating songs. Keep worker authentication and compatibility checks on the version route.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: coordinate overlapping NAS instances`.

### Task 3 · Build the NAS image

**Files** Create `deploy/Dockerfile`, `.dockerignore` and `deploy/compose.yaml`. Test in `deploy/tests/test_image.py`.

**Interfaces** Compose services `stem-blue` and `stem-green` accept `BLUE_IMAGE` and `GREEN_IMAGE`, `SLOT` and `BUILD` per slot. Listen on internal port 8420.

- [ ] Write failing tests for missing React entry point, AI packages, root execution, writable root, lost data after restart and exposed slot ports.
- [ ] Run `uv run pytest deploy/tests/test_image.py -q` and confirm failure on the missing behavior.
- [ ] Build web/dist using npm ci and npm run build in a Node stage. Install frozen base dependencies only in python:3.12-slim for linux/amd64. Copy assets and run python -m stemapp.nas as a fixed non-root UID.
- [ ] Configure per-slot profiles, private network, read-only root, shared local /data, writable tmpfs /tmp, read-only control directory, 512 MB cap, health check and unless-stopped restart. Remove retired containers after draining to prevent stale startup.
- [ ] Run `docker build --platform linux/amd64 -f deploy/Dockerfile -t stem-test .` and verify a clean start using a freshly migrated disposable folder.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `build: package the CPU-only NAS service`.

### Task 4 · Switch Nginx without interrupting clients

**Files** Create `deploy/nginx/nginx.conf`, `deploy/dsm/proxy.py`. Modify `deploy/compose.yaml`. Test in `deploy/tests/test_proxy.py`.

**Interfaces** `switch(slot: str, expected_build: int) -> None` and `drained(slot: str) -> bool` use a directory-mounted upstream include and the previous Nginx worker PIDs.

- [ ] Write failing tests for invalid candidate configuration, spoofed forwarded headers, blocked private probes, byte ranges, session reuse, lazy assets from the old build and a streaming upload across reload.
- [ ] Run `uv run pytest deploy/tests/test_proxy.py -q` and confirm failure on the missing behavior.
- [ ] Bind only stem-proxy to 127.0.0.1:8420. Trust the DSM edge alone for sanitized client IP, HTTPS and public host. Deny internal and health routes externally. Disable request buffering for uploads and allow multipart overhead above the application limit.
- [ ] Copy immutable hashed assets into a shared read-only serving directory before activation. Retain assets for the supported browser session lifetime. Route HTML uncached to the active slot.
- [ ] Test a complete candidate config with nginx -t before atomic replacement. Reload gracefully and verify the build through a private proxy-only probe over a new connection. Detect drain by old worker exit and zero remaining old requests.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: switch NAS traffic through Nginx`.

### Task 5 · Reconcile DSM deployments

**Files** Create `deploy/dsm/update.py`, `deploy/dsm/state.py` and `deploy/download.py`. Test in `deploy/tests/test_reconcile.py`.

**Interfaces** `latest(installed: int) -> Release | None` uses task 1 and authenticated GitHub APIs. `reconcile() -> None` uses tasks 2–4. Journal fields include active, previous, candidate, build, digest, phase and quarantined builds.

- [ ] Write failing tests for overlapping polls, first boot, low RAM or disk, bad digest, incompatible live job, failed readiness, failed switch, failed rollback, hung drain and reboot at every phase.
- [ ] Run `uv run pytest deploy/tests/test_reconcile.py -q` and confirm failure on the missing behavior.
- [ ] Implement paginated private release discovery with bounded timeouts, read-only credentials and sanitized errors. Never forward authorization across unrelated redirect hosts.
- [ ] Take a nonblocking host lock. Persist each phase using fsync and atomic rename outside application storage. Compare the journal with the routed build, coordinator and actual healthy containers before each run. Recover the last verified route on ambiguous restart.
- [ ] Check disk for the image, database backup and temporary files, and memory for the second slot using measured peaks. Pull by digest, check compatibility with current schema and outstanding leases, migrate once and start only the candidate. Probe every 2 seconds for up to 60 seconds.
- [ ] Switch via task 4, transfer designation and verify sole ownership. Observe the routed build for 60 seconds. Retain the last good digest. Block reuse and report if draining exceeds 10 minutes, leaving requests intact.
- [ ] On failure restore and verify the last good route and ownership before retiring the candidate. Quarantine broken builds, retry transient errors next poll and support explicit retry. On initial failure leave traffic closed.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: reconcile and recover DSM deployments`.

### Task 6 · Update Windows between jobs

**Files** Create `deploy/windows/launcher.py`, `deploy/install-worker.ps1`. Modify `server/stemapp/worker/{loop,client,__main__}.py`. Test in `deploy/tests/test_launcher.py`.

**Interfaces** `stage(release: Release) -> Path` uses tasks 1 and 5. `python -m stemapp.worker --check` probes GPU, imports and authenticated NAS version without claiming. Exit 42 signals a clean drain to the launcher.

- [ ] Write failing tests for cold install, duplicate launch, skipped builds, corrupted staging, interrupted pointer change, lost final acknowledgment, GPU failure, incompatible NAS and failed rollback.
- [ ] Run `uv run pytest deploy/tests/test_launcher.py -q` and confirm failure on the missing behavior.
- [ ] Install a single scheduled launcher with restricted per-account files, startup trigger, one-minute failure restart, sign-in fallback and -Uninstall preserving data. Use a Windows process lock. Keep models, logs, credentials and pending results outside versions.
- [ ] Poll at startup and every 300 seconds independently of the job loop. Verify ZIP, prepare a version directory with `uv sync --frozen --extra worker --no-dev` and shared cache, and check protocol intersection before requesting drain.
- [ ] Use a persistent drain flag checked before claims. Finish any accepted job including a claim racing with the flag. Resume interrupted uploads by job ID until confirmed or terminal. Exit 42 only at idle. On restart prioritize unfinished work with the prior environment.
- [ ] Journal the prior version before atomic pointer replacement. Run --check after the old process exits. Start a single claim loop on success. Otherwise revert, verify and quarantine. If neither works, keep all work and surface the existing update-required message.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: update the Windows worker between jobs`.

### Task 7 · Send failure-only email

**Files** Create `deploy/incidents.py`, `server/stemapp/nas/routes_deploy.py`. Modify `server/stemapp/nas/{app,db}.py`, `deploy/windows/launcher.py` and `deploy/dsm/update.py`. Test in `deploy/tests/test_incidents.py`.

**Interfaces** `report(host: str, build: int, phase: str, cause: str, rollback: str) -> None`. `POST /deploy/incidents` accepts only bounded reports with a distinct hashed reporting key.

- [ ] Write failing tests for successful polls remaining silent, successful rollback producing one failure, repeated failure suppression, resolution then recurrence, invalid keys, redaction and offline replay.
- [ ] Run `uv run pytest deploy/tests/test_incidents.py -q` and confirm failure on the missing behavior.
- [ ] Persist a Windows outbox and retry until acknowledged. Use a stable incident ID for replay and record resolution without sending email. Rate-limit the report endpoint and prevent access with the job key.
- [ ] Mount the reporting route in the NAS application. Store the reporting key hash separately from job credentials and verify that rotating it leaves active jobs untouched.
- [ ] Collect incidents through a local-only queue outside public routes. Deduplicate by host, build and phase until resolution. Emit one sanitized summary and exit nonzero for new failures even if rollback succeeds. Suppress normal task output and repeated failures.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `feat: route failed updates to DSM task email`.

### Task 8 · Publish only verified pairs

**Files** Create `.github/workflows/release.yml`, `deploy/publish.py` and `deploy/tests/test_pair_e2e.py`. Test in `deploy/tests/test_publish.py`.

**Interfaces** `publish(build: int, commit: str, image: str, bundle: Path) -> None` emits task 1 metadata. `build` is github.run_number for this stable workflow.

- [ ] Write failing tests for a failing job preventing promotion, partial assets hidden in draft, reruns preserving immutable releases, a slow older build and a fake worker completing a job against the packaged NAS.
- [ ] Run `uv run pytest deploy/tests/test_publish.py -q` and confirm failure on the missing behavior.
- [ ] Trigger on every push to main. Run npm ci, test, build and Playwright in web, Linux NAS tests without worker extras, Windows worker tests with the extra and deployment tests on their required platforms. Use pinned actions and read-only permissions by default.
- [ ] Build and smoke-test the exact image and worker bundle. Run `uv run pytest deploy/tests/test_pair_e2e.py -q` against disposable services with fake processing. Transfer the verified artifacts between jobs without rebuilding.
- [ ] Require all checks before a narrowly scoped publication job pushes the commit-tagged image to private GHCR. Record its digest, upload bundle and manifest to a draft, verify both and publish last. Never select by latest tag. Reject mutable replacement on rerun.
- [ ] Use failed-run email settings for owner-triggered pushes. For other actors configure a failure-only owner email step with protected mail credentials and no deployment secrets. Validate workflow syntax with actionlint.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `ci: publish matched private NAS and worker builds`.

### Task 9 · Bootstrap and document recovery

**Files** Create `deploy/bootstrap.ps1` and `docs/deployment.md`. Update `docs/setup-nas.md`, `README.md` and `start.ps1`. Test in `deploy/tests/test_bootstrap.py`.

**Interfaces** `deploy/bootstrap.ps1 -OutputDirectory <path>` assembles versioned host tools and example settings without secrets. `start.ps1` starts separate local NAS and worker processes.

- [ ] Write failing tests for missing controller modules, credentials accidentally bundled, mismatched first release, repeat installation and restore to a clean directory.
- [ ] Run `uv run pytest deploy/tests/test_bootstrap.py -q` and confirm failure on the missing behavior.
- [ ] Bundle the stable updater modules and proxy configuration with explicit imports and pinned runtime prerequisites. Include instructions for upgrading the host tools independently.
- [ ] Document DSM folder ownership, Compose paths, TLS edge, GitHub read scopes, credential rotation, initial deployment to blue, Windows installer and five-minute DSM schedule. Configure email only on abnormal task exit. Include changing the public address and replacing keys.
- [ ] Document pausing both pollers, inspecting state, pinning the last good pair, verifying compatibility, retrying a quarantined build and reenabling automation. Rehearse consistent database and song restoration on a copy. Keep local development independent of private releases.
- [ ] Repeat the command and require all cases to pass.
- [ ] Commit the listed files as `docs: provide deployment bootstrap and recovery procedures`.

### Task 10 · Rehearse on the target hardware and enable deployment

**Files** Create `docs/deployment-trials.md` for sanitized evidence. Update `docs/deployment.md` with measured limits.

**Interfaces** Use task 9 with two successive private builds from task 8. Record commit, build, digest, machine, observed result and rollback for each trial. Mark unrun trials explicitly.

- [ ] Complete parent task 15. Run `uv run pytest server/tests deploy/tests` in the appropriate platform jobs and `npm --prefix web run e2e` against disposable data. Resolve failures before live trials.
- [ ] **Manual** Verify Synology NAS CPU compatibility, scheduler environment, registry access and email delivery. Keep automatic production polling disabled during rehearsal.
- [ ] **Manual** Measure resident memory with three players and a 300 MB upload. Target under 300 MB for the steady NAS application. Record both slots, Nginx and DSM headroom during overlap. Stop rollout if the NAS cannot sustain the transition.
- [ ] **Manual** Switch blue to green and back during playback, an upload and a GPU job. Confirm continuity on phones, retained settings, old asset access, one completed song and no duplicate split. Verify an idle PC updates within one poll plus staging time.
- [ ] **Manual** Reboot DSM during activation. Restart Windows without signing in and process generated audio. Verify GPU fallback at sign-in if needed. Confirm recovery after missing several builds.
- [ ] **Manual** Exercise failed CI, expired credentials, bad readiness and failed worker startup. Check each failure email, rollback outcome, deduplication and silence after success. Restore a backup to a separate folder and verify playback.
- [ ] **Manual** With the owner's recorded deployment authorization, complete parent task 16 installation and migration. Enable both update schedules and verify actual versions and first successful polls. Keep the original library untouched.
- [ ] Commit sanitized trial evidence and runbook corrections as `docs: record deployment acceptance results`.
