# Automatic deployment for the practice player

24 December 2026 · Approved by the owner

This extends the [NAS and worker design](2026-12-24-nas-and-worker-design.md). It replaces the PC image build and manual import in [task 14](../plans/2026-12-24-nas-and-worker.md) and adds Nginx and a temporary second web instance. The service split, access controls, device trials, backup and song migration still apply. The current Windows-only app is not ready for this deployment.

## Decisions from the owner

Every push to main starts GitHub Actions. Both machines check for updates every five minutes. The Synology NAS starts deployment immediately on detection, even during a lesson. Nginx switches between blue and green so practice can continue. The Windows PC updates automatically after finishing its current song. Send email only for failures.

Everything below is a proposed implementation choice. Success means playback, sessions, uploads and GPU work survive routine updates. This does not provide redundancy for a NAS outage. No inbound deployment endpoint, GitHub runner on the NAS, GPU container or separate notification service is needed.

## One release for both machines

1. Run web, Linux NAS and Windows worker tests, including the shared protocol and a fake-engine end-to-end check. Build the React assets into a Linux amd64 FastAPI image without AI dependencies. Smoke-test the image and Windows package before promotion.
2. Publish the image to private GHCR by digest. Publish a private GitHub Release with the Windows source bundle, locked dependencies and a manifest containing commit, ordered build number, image digest, bundle SHA-256 and supported protocol and schema ranges. The PC prepares a separate environment with uv using the existing CUDA stack and shared download cache. Never bundle local secrets, models or songs.
3. Publish the complete release last. Both updaters select the highest passing build on main, ignoring drafts, partial uploads, stale reruns and older builds finishing late. If multiple builds land between polls, install the newest eligible pair. A failed build leaves the prior release available.
4. Use scoped read-only credentials on each machine for only the required private resources. Restrict local files to the updater account, keep tokens out of logs and containers, and verify downloaded artifacts before activation. Give publishing rights only to the release job. Trust merges to main as code execution on both hosts.

## DSM traffic and storage

Browser and worker → DSM HTTPS reverse proxy → loopback-only stem-proxy → stem-blue or stem-green on a private Docker network.

DSM terminates TLS. Preserve the public host and scheme, overwrite untrusted forwarded headers at the edge and trust only the configured proxy chain. Support streaming 300 MB uploads and audio range requests. Keep health and deployment controls private. Run application containers without root, with a read-only root, temporary scratch space and a persistent local /data mount. Keep the Docker socket outside all containers.

Both slots use the same NAS folder for SQLite, accounts, sessions, queue, songs and settings. Keep deploy state and proxy configuration separate from application writes. Retain prior hashed web assets for open clients. Keep session keys stable. Use short SQLite transactions, unique temporary files and atomic publication. Enforce a single background coordinator with a host-local lock shared by both slots. Standby must never run startup recovery, cleanup or duplicate queue work. HTTP handlers in either version must tolerate overlapping requests.

## Switching versions

1. A DSM scheduled task takes an exclusive deployment lock. Persist active and prior digests, route, deployment phase and failed versions across restarts. Check disk, memory and compatibility before changing anything. Defer low-resource or incompatible releases with a failure email. Keep the running service available.
2. Pull and verify the inactive image. Allow only backward-compatible, transactional schema expansion under one migration lock. Take a consistent SQLite backup first if changes are needed. Both binaries must support the resulting schema and existing worker jobs. Block destructive changes for separate maintenance. Never restore an old database automatically over new uploads.
3. Start the candidate with background work disabled. Probe its version, API, database access, storage and static assets directly without altering real songs. On failure stop the candidate and keep the old route.
4. Validate the new Nginx configuration, atomically replace the route and [reload gracefully](https://nginx.org/en/docs/control.html). Verify the routed version through a fresh connection. Transfer coordinator ownership under the lock. Monitor for one minute. Wait for old Nginx workers and active requests to drain before stopping the old slot. If draining stalls, leave it running, block reuse and alert.
5. On activation failure restore the previous route and coordinator, verify them and retain diagnostics. Keep the last good image locally. Suppress repeat attempts for a broken build until a newer release or explicit retry. Retry transient connectivity failures on later polls. After power loss reconcile the journal, actual route and live containers before deploying again. Default to the last verified version if the switch was incomplete.

## Windows update

A stable scheduled launcher owns the worker process and update lock. Check on startup and every five minutes. Stage and verify the newest release in a separate directory. Leave models, configuration, keys and resumable work outside version directories. Confirm the live NAS accepts the new protocol before switching. Either machine can miss several releases.

When an update is pending, pause new claims once a compatible replacement is available. Finish any accepted job including uploads and NAS confirmation, or reach a terminal outcome under existing cancellation and failure rules. A network interruption is not completion. Resume missing pieces after reconnection without splitting twice. Maintain support for the active job protocol on DSM throughout the switch.

At idle, stop the worker, atomically select the staged environment and verify imports, GPU availability and NAS handshake before enabling claims. On failure return to the previous working environment and report the failure. Never run two claim loops. If neither version is compatible keep the queue intact and show the existing update-required message.

## Failure email

- Enable [failed workflow emails](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs) for the owner's pushes. GitHub directs these to the triggering account. If others push, include explicit owner notification for their failed runs.
- Configure [DSM Task Scheduler](https://kb.synology.com/en-af/DSM/help/DSM/AdminCenter/system_taskscheduler?version=7) to email only on abnormal exit. Return a nonzero result for new incidents, including successful recovery from a failed deployment. Include host, build, phase, sanitized cause and rollback outcome.
- The Windows launcher persists failed update reports and retries delivery to a narrow authenticated NAS endpoint with a separate reporting credential. The DSM task collects them for the same failure email. Deduplicate by host, build and failure until resolved. Routine idle checks, busy workers and successful deployments stay silent. A powered-off PC or stopped scheduler cannot report its own outage.

## Verification and handover

Before enabling updates, document first installation, credentials and rotation, health checks, pausing automation, manual rollback, retry and backup restoration. Bootstrap with one verified release and one active slot. Verify on the real Synology NAS that both slots fit during three simultaneous players and a 300 MB upload. Preserve the original steady-state memory target. Test a switch mid-upload, mid-playback and mid-worker job, including an old browser requesting assets after the switch. Confirm no lost session, interrupted audio, duplicate work or missing files.

Exercise broken builds, failed readiness, post-switch failure, interrupted migration, reboot mid-switch, expired credentials, offline PC, skipped releases and failed worker startup. Verify rollback retains new data, a single failure email reaches the owner and success stays silent. Leave exact ports, script layout, probe timeouts, retention periods and test tooling to the builder.
