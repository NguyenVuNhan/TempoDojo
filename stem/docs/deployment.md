# Automatic updates

Every push to `master` that changes `stem/` and passes the tests reaches the NAS and the PC by itself. Both look every five minutes.

- **NAS:** starts the new version next to the old one, moves everyone over, then stops the old one. Playing and uploading go on.
- **PC:** finishes its song first, then changes version.
- If the new version doesn't work, the old one stays or comes back, and you get one email. Success is silent.

> Not tried on the real NAS and PC yet. Go through [deployment-trials.md](deployment-trials.md) before relying on it. The Synology menu names
> are unchecked too; if one differs, trust the NAS.

## What you need

- This is the more careful way to run the NAS, for whoever is at home with SSH. [setup-nas.md](setup-nas.md) with Container Manager is simpler.
- Steps 1 and 3 of [setup-nas.md](setup-nas.md) (address, reverse proxy, router) stay as they are. This page replaces steps 2 and 4.
- Two GitHub tokens, made under **Settings > Developer settings**:

  | Token | Allows | Used by |
  |---|---|---|
  | Fine-grained, only the repository TempoDojo, **Contents: Read-only** | finding and downloading releases | NAS and PC (make one each) |
  | Classic, only `read:packages` | downloading the image | NAS |

- On this PC, in the folder `stem` of the repository: `pwsh deploy\bootstrap.ps1 -OutputDirectory C:\temp\tools`. It makes a folder with a part `nas` and a part `pc`,
  without any keys.

Whoever can push to `master` can run code on both machines. Protect your GitHub account with two-factor sign-in.

The repository is public, so anyone can read the code and the releases, and the tests also run on pull requests from strangers. Those get no
keys and can't publish. Under **Settings > Actions > General**, require approval for all external contributors. Never put keys or your own
address in the repository. The image stays private.

**Once, on GitHub:** the images belong to the repository STEM came from. On your profile, under **Packages**, open `practice-player-nas` and
`practice-player-worker`, and under **Package settings > Manage Actions access** add TempoDojo with the role **Write**. Without that,
publishing fails and neither machine changes.

## The NAS

Coming from the set-up by hand? Wait until no song is being split, then **stop and delete the old project** in Container Manager.
Two versions of it must never use the same songs. The songs folder stays.

1. Make a shared folder `practice-player` for the songs, unless you have it already. Your user needs write access.
   Then make the folder `/volume1/docker/practice-player` and copy everything inside `nas` into it, so that `deploy` and
   `settings.example.env` are directly in there. Copy `settings.example.env` to `settings.env` and fill it in.
2. Turn on SSH for a moment, sign in, become root with `sudo -i`, and run:

   ```sh
   cd /volume1/docker/practice-player
   mkdir -p state control route
   (umask 077; cat > github.txt)          # paste the fine-grained token, Enter, Ctrl+D
   synoacltool -del .                     # DSM's own permissions, which chmod doesn't show. "Not in ACL mode" is fine
   chown -R root:root . && chmod -R go-w . && chmod 700 state && chmod 755 . control route
   find deploy settings.env -exec synoacltool -del {} \; 2>/dev/null
   chmod -R go-w deploy settings.env
   docker login ghcr.io -u NguyenVuNhan   # with the classic token
   python3 --version                      # 3.8 or newer
   docker compose version
   sh deploy/dsm/update.sh; echo "result $?"
   ```

   The last line downloads and starts the newest release, which takes a few minutes. It prints only `result 0` when all is well.
   No release yet? It also prints `result 0`, and nothing runs. Push to `master` first.
3. A new installation shows its set-up code in the log: `docker logs stemapp-stem-blue-1`.
4. **Control Panel > Task Scheduler > Create > Scheduled Task > User-defined script**
   - User: `root`. Schedule: daily, every 5 minutes, from 00:00 to 23:55.
   - Script: `sh /volume1/docker/practice-player/deploy/dsm/update.sh`
   - **Send run details by email**, and tick **only when the script terminates abnormally**.
   - Email itself is set up under **Control Panel > Notification**. Send a test message.
5. Turn SSH off again.

Only root may write in this folder, because the task runs what is in it as root. The script checks the owner and the
usual permissions and refuses otherwise. It can't see DSM's own permissions (ACLs), so don't give anyone access to it in File Station.

**Memory:** an update waits, with an email, unless `STEMAPP_PEAK_MB` is free. Set it to what the trials measure for the second version.

## The PC

You need [uv](https://docs.astral.sh/uv/), PowerShell 7, Python 3.12 (`uv python install 3.12`) and a current NVIDIA driver. Coming from Docker?
Run `docker compose down` in `deploy\pc` first: two workers would take each other's songs.

1. On the NAS, as root, make the PC's two keys. Each is shown once:

   ```sh
   docker exec stemapp-stem-blue-1 python -m stemapp.nas new-worker-key
   docker exec stemapp-stem-blue-1 python -m stemapp.nas new-report-key
   ```

   After an update the container may be called `stemapp-stem-green-1`; `docker ps` shows which one runs.
2. In `%LOCALAPPDATA%\stemapp-worker`, save the first as `key.txt`, the second as `report.txt` and the PC's fine-grained token as `github.txt`.
3. Models somewhere other than `E:\stem-ai-library\models`? Set `STEMAPP_MODELS` as an environment variable of your account first.
   The same goes for `STEMAPP_YTDLP_COOKIES`.
4. In the `pc` folder, in PowerShell 7 as administrator:

   ```powershell
   .\deploy\install-worker.ps1 -Nas https://songs.yourname.synology.me
   ```

   It asks for your Windows password, so that the worker starts with the PC, before anyone signs in. If the graphics card can't be used
   that way, run it again with `-AtLogon`: then the worker starts when you sign in, without a password.

The first start downloads several GB. The logs are `launcher.log` and `worker.log` in `%LOCALAPPDATA%\stemapp-worker`.
`install-worker.ps1 -Uninstall` removes the task and leaves the files.

## TempoDojo

To use STEM in TempoDojo, continue with [cloudflare.md](cloudflare.md).

## Emails

You get one email per problem, and another only if it comes back after being solved. It names the machine, the build, the step, the cause and
whether the old version is back. More detail is in `state/update.log` on the NAS and `launcher.log` on the PC.

- **GitHub** mails you itself when the checks fail (**Settings > Notifications > Actions**, only failed workflows).
- The **NAS** sends the PC's problems too. If they can't reach each other, the report waits on the PC.
- Trouble that often passes, such as GitHub not answering, is only mailed after half an hour.
- `--retry` and `--rollback` always say how it went, whether or not there was an email.
- Nobody can report that a machine is off, or that its scheduled task was removed.

## Everyday tasks

On the NAS, as root in `/volume1/docker/practice-player`. On the PC, in `%LOCALAPPDATA%\stemapp-worker`.

| | NAS | PC |
|---|---|---|
| **Which build?** | `cat state/journal.json`: `active` | `current.json` |
| **Pause updates** | untick the task in Task Scheduler | make an empty file `paused` |
| **Go on** | tick it again | delete `paused` |
| **Back to the version before** | `sh deploy/dsm/update.sh --rollback` | see below |
| **Try a failed build again** | `sh deploy/dsm/update.sh --retry 12` | delete `quarantine-12` |

After going back, the version you left is skipped and the next newer one is installed as usual. To stay where you are, pause as well.

If going back says "Incompatible worker lease", the PC is in the middle of a song that the older version can't take over. Pause the PC and
try again when the song is done. A PC with a newer version than the NAS understands does nothing until it goes back too.

Going back on the PC, from build 12 to build 11, whose folder must still be in `versions`:

```powershell
cd $env:LOCALAPPDATA\stemapp-worker
New-Item quarantine-12
Set-Content drain.json '[11, 12]'
```

It finishes its song first. This also sends an email, as the PC can't tell it from a failure.

NAS and PC may run different builds as long as they understand each other. If they don't, the song list says that the PC needs updating, and
songs wait.

## New keys and addresses

- **GitHub token:** replace `github.txt`. For the image, repeat `docker login ghcr.io`.
- **Worker key:** make a new one as above, replace `key.txt`, and run `install-worker.ps1 -Restart`. The old key stops at once, and a song in progress continues.
- **Reporting key:** the same with `new-report-key` and `report.txt`. It never affects a song.
- **Address or songs folder:** both are only read when the app starts, so this stops it for about a minute. Pause updates, change
  `settings.env`, and then:

  ```sh
  docker rm -f $(docker ps -aq --filter name=stemapp-stem-)
  rm route/upstream.conf
  sh deploy/dsm/update.sh
  ```

  After a new address, also change the reverse proxy, and run the installer on the PC again with it.

## Backup and restoring

The app copies its database to `backup/app.db` in the songs folder every day. Back up the whole folder with Hyper Backup. Never copy the
live `app.db`.

To restore, always into a **new** folder:

1. Pause updates.
2. Copy `songs` from the backup into the new folder, and `backup/app.db` to `app.db`. Make your user the owner: `chown -R 1026:100 <folder>`.
3. Try it on another port first, without touching the real one. Use the image from `state/journal.json`:

   ```sh
   docker run --rm -u 1026:100 -v <folder>:/data <image> python -m stemapp.nas.deployment migrate
   docker run --rm -u 1026:100 -v <folder>:/data -p 127.0.0.1:8499:8420 -e STEMAPP_ADDRESS=http://localhost:8499 <image>
   ```

   Look at it from the PC through `ssh -L 8499:localhost:8499 you@nas`, at `http://localhost:8499`.
4. To switch, change `STEMAPP_DATA` to the new folder as described above under **Address or songs folder**.

An update never puts back an old database by itself, because songs added since would be lost. A copy from just before a change of the tables
is in `backup/pre-migration.db`.

## Updating the updater

The tools on the NAS and the launcher on the PC don't replace themselves. When something in `deploy/` changes, run `bootstrap.ps1` again. On the
NAS, pause, replace the `deploy` folder, repeat the `synoacltool`, `chown` and `chmod` lines from above, and go on. If `compose.yaml` or
`nginx.conf` changed, also run `docker rm -f stemapp-stem-proxy-1` and `sh deploy/dsm/update.sh`, which interrupts the app for a few
seconds. On the PC, run the installer again. `version.txt` says which commit they are from.

## For whoever changes the app

During an update the old and the new version run at the same time, on the same database, with a worker that may be older. So a change to what
they share takes **two releases**, each installed before the next:

- **Tables** (`server/stemapp/nas/db.py`). First release: only raise `NEWEST_SCHEMA`. Second: raise `SCHEMA`, add the step to `expand`, and add
  `deploy/tests/fixtures/schema-N.sql`. Only ever add tables and columns. A test fails if the tables change without this.
- **Messages between NAS and PC** (`server/stemapp/shared.py`). First release: raise `PROTOCOL`, leave `OLDEST_PROTOCOL`, and keep answering older
  workers the old way. Second: raise `OLDEST_PROTOCOL` and remove the old way.

Otherwise the NAS refuses the release and mails you "Incompatible…" or "Expansion would break rollback". Nothing breaks.

The build number is the run number of `.github/workflows/stem.yml` plus 100. Don't rename that file: the count would start again, and both machines
would ignore the new builds.
