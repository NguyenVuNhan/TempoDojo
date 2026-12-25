# Setting up the NAS and the PC

For a Synology NAS with an Intel or AMD processor and Container Manager (written for DSM 7).
The NAS keeps the songs and serves the app. The PC only splits songs.

> The Synology menu names below have not been checked on the real NAS yet. If one differs, trust the NAS.

> This page starts the app by hand, and updates it only when you do. To have the NAS and the PC update themselves, follow
> [deployment.md](deployment.md) instead of steps 2 and 4.

## 1. An address

1. **Control Panel > External Access > DDNS > Add.** Provider Synology, and pick a name, such as `yourname.synology.me`.
2. **Control Panel > Security > Certificate > Add**, get one from Let's Encrypt for `*.yourname.synology.me`.
   Wildcard certificates work for Synology's own names only.
3. The app's address will be `https://songs.yourname.synology.me`.

## 2. The app on the NAS

GitHub builds the images after every change to `stem/` on `master` and keeps them at `ghcr.io/nguyenvunhan`. They are private, so each machine
signs in once with a token that can only read them: GitHub > **Settings > Developer settings > Personal access tokens (classic)**,
with only `read:packages` ticked.

1. On the NAS, make a shared folder `practice-player`.
2. **Control Panel > Terminal & SNMP**: turn on SSH for a moment, then `ssh you@nas` and run
   - `id`, to see your user and group number
   - `sudo docker login ghcr.io -u NguyenVuNhan`, with the token as the password

   Turn SSH off again.
3. Change the marked lines in `deploy/nas/compose.yaml`, then **Container Manager > Project > Create** with it.
4. The container's log shows a **set-up code**. If there are several, use the last one.

## 3. Letting people in

1. **Control Panel > Login Portal > Advanced > Reverse Proxy > Create**
   - Source: HTTPS, `songs.yourname.synology.me`, port **8443**
   - Destination: HTTP, `localhost`, port 8420
   - Make a **second rule just like it, but with source port 443**. It serves people inside the studio (step 5) and must not be
     reachable from outside.
   - Custom header, on both rules: `X-Real-IP` with the value `$remote_addr`. Without it the app can't slow down password guessing per address.
2. **Control Panel > Security > Certificate > Settings**: use the wildcard certificate for both rules.
3. On the router, forward outside port **443** to the NAS, port **8443**. Forward nothing else. In particular, never 5000 or 5001,
   which are the NAS's own admin pages.
4. Close the other ways in to the NAS's own pages:
   - **Control Panel > External Access > QuickConnect**: off, unless you use it on purpose. It reaches the NAS without any forwarding.
   - **Control Panel > External Access > Router Configuration**: remove every rule there. On the router, turn off **UPnP**, or delete
     the entries for the NAS, because programs can open ports through it.
   - If your internet connection has **IPv6**, forwarding rules don't protect it. In the router's IPv6 firewall, refuse incoming
     connections to the NAS (most routers already do).
5. From a phone on **mobile data**:
   - `https://songs.yourname.synology.me` opens the app's set-up page.
   - None of these may show a Synology page, with your bare public address and with `yourname.synology.me`: `https://…`, `http://…`,
     `http://…:5000`, `https://…:5001`. If one does, remove the forwarding and fix that first.
   - On a page such as "IPv6 port scanner", check the NAS's IPv6 address, if it has one, for ports 80, 443, 5000, 5001 and 8443.
6. From the studio's Wi-Fi, open the same address. If it only works from outside, your router can't reach its own address: add a
   local DNS entry for `songs.yourname.synology.me` with the NAS's address in the studio. The rule on port 443 then answers.
7. Open the app and create your account with the set-up code. Add people under your name > **People**, and send them their link.

If nothing works from mobile data, your internet provider may share one public address between homes. Compare the address shown by
the router with the one shown by a "what is my IP" page; if they differ, that is why, and the app needs another way in, such as Cloudflare.

## 4. The PC

You need Docker Desktop and a current NVIDIA driver. In Docker Desktop, turn on **Settings > General > Start Docker Desktop when
you sign in**: the worker starts with it.

1. Make its key: in Container Manager, open the container's terminal and run `python -m stemapp.nas new-worker-key`. It is shown once.
2. On the PC, in `deploy\pc`: copy `.env.example` to `.env` and fill in the address and the key.
3. In the same folder:

   ```powershell
   docker login ghcr.io -u NguyenVuNhan   # once, with the same kind of token
   docker compose up -d
   ```

   The first time downloads several GB. To build it on the PC instead, run `docker compose up -d --build`.
4. Restart the PC, sign in to Windows, and add a song from your phone.

The worker comes back by itself after a crash. After the PC restarts, someone has to sign in to Windows first, because Docker Desktop
only runs then. Its log: `docker compose logs -f`. To stop it: `docker compose down`.

## 5. Moving your songs

1. On the PC: `uv run python -m stemapp.worker.export E:\stem-ai-library E:\for-the-nas`
2. Copy the folders inside `E:\for-the-nas` into `practice-player\import` on the NAS.
3. They appear in the app within a minute or two, with your settings. The library on the PC is never changed.

## Later

- **Update:** on the NAS, in Container Manager, get the new `latest` image and **Project > Build**. On the PC, in `deploy\pc`:
  `docker compose pull; docker compose up -d`. If the two don't match, songs show "The PC needs updating" and nothing is lost.
- **Go back:** every version is also kept under its own name, such as `:sha-1a2b3c4`. Put that in place of `latest`.
- **New worker key** (if the PC is lost): repeat step 4. The old key stops working at once.
- **Forgot your own password:** in the container's terminal, `python -m stemapp.nas owner-link`.
- **Back up** the shared folder `practice-player`. `backup\app.db` is a copy of the accounts and settings made every day.
- **Restore:** stop the project, put the folder back, copy `backup\app.db` over `app.db`, and start.
- **Another address:** change `STEMAPP_ADDRESS`, the reverse proxy rule and the worker's address. Everyone signs in again.
- **Undo everything:** remove the router's forwarding first, then the reverse proxy rule, then the project.
