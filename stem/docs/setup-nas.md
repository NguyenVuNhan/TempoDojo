# Setting up the NAS and the PC

For a Synology NAS with an Intel or AMD processor and Container Manager (written for DSM 7).
The NAS keeps the songs and serves the app. The PC only splits songs.

> The Synology menu names below have not been checked on the real NAS yet. If one differs, trust the NAS.

> New versions reach the NAS by themselves if a Watchtower runs there, and STEM is away for about 20 seconds then. [deployment.md](deployment.md)
> describes another way, without that gap and with an automatic way back, but it needs SSH and root.

## 1. An address

1. **Control Panel > External Access > DDNS > Add.** Provider Synology, and pick a name, such as `yourname.synology.me`.
2. **Control Panel > Security > Certificate > Add**, get one from Let's Encrypt for `*.yourname.synology.me`.
   Wildcard certificates work for Synology's own names only.
3. The app's address will be `https://songs.yourname.synology.me`.

## 2. The app on the NAS

GitHub builds the image after every change to `stem/` on `master` and keeps it at `ghcr.io/nguyenvunhan/practice-player-nas`. Set that package to
**Public** once, under **Package settings > Change visibility**, so that the NAS needs no sign-in. The image holds no passwords or keys. A
package can't be made private again.

1. In File Station, make two folders **side by side** in the shared folder `docker`: `practice-player` for the project and
   `practice-player-data` for the songs.
2. Choose the account STEM runs as, best one with few rights. It needs to read and write `practice-player-data`. Its two numbers: in
   **Control Panel > Task Scheduler**, make a **User-defined script** with that account as the user and `id` as the script, run it once,
   look under **Action > View Result**, and delete the task.
3. Make the tunnel, step 1 of [cloudflare.md](cloudflare.md). The project doesn't start without its token.
4. Copy `deploy/nas/.env.example` to a file called `.env`, fill it in, and put it in the folder `practice-player`.
5. **Container Manager > Project > Create**: that folder as the path, and `deploy/nas/compose.yaml` as the source. Leave out the web portal
   if it offers one.
6. The log of the container `app` shows a **set-up code**. If there are several, use the last one.

**New versions:** the project has no updater of its own. A [Watchtower](https://watchtower.nickfedor.com) that runs with
`WATCHTOWER_LABEL_ENABLE`, in any project, follows the label on `app`, and every other container with that label.

**First look whether one already runs on the NAS.** Then STEM needs nothing more. Never add a second one like this: when a Watchtower starts, it
removes every other one it finds. If there is none, make a folder `docker/watchtower` and a project `watchtower` with this, which looks every hour:

```yaml
name: watchtower
services:
  watchtower:
    image: nickfedor/watchtower:1.26.0
    restart: unless-stopped
    read_only: true
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]
    mem_limit: 128m
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock
    environment:
      TZ: Asia/Ho_Chi_Minh
      WATCHTOWER_LABEL_ENABLE: "true"
      WATCHTOWER_UPDATE_ON_START: "true"
      WATCHTOWER_POLL_INTERVAL: "3600"
      WATCHTOWER_CLEANUP: "true"
```

It needs Docker 24 or newer. `STEM_TAG` in `.env` has to be `latest`. Watchtower controls Docker, and with it the whole NAS, so its version is
fixed and it has no port. To look for a new version at once, restart its project. Without Watchtower, do it by hand, see below.

## 3. Opening it at home

This web app is only for you, on your home network. Other people use TempoDojo, which reaches the NAS another way.

1. **Control Panel > Login Portal > Advanced > Reverse Proxy > Create**
   - Source: HTTPS, `songs.yourname.synology.me`, port **443**
   - Destination: HTTP, `localhost`, port 8420
   - Custom header: `X-Real-IP` with the value `$remote_addr`. Without it the app can't slow down password guessing per address.
   - **Access control profile:** make one first, under **Access Control Profile** on the same page. Allow your home network, such as
     `192.168.1.0/24`, and below that deny everyone else. Then choose it in this rule.
2. **Control Panel > Security > Certificate > Settings**: use the wildcard certificate for this rule.
3. On your router or home DNS server, add a local DNS entry for `songs.yourname.synology.me` with the NAS's address at home. The PC needs
   it too.
4. Never forward port 8422 on the router, nor 5000 and 5001, which are the NAS's own admin pages. Port 443 may stay forwarded if other
   apps on the NAS need it: the access control profile keeps strangers out of this one. If nothing needs it, close it, and turn off
   **QuickConnect** and **UPnP** as well.
5. If your internet connection has **IPv6**, the same goes for the router's IPv6 firewall. Add your home's IPv6 network to the profile only
   if the page doesn't open at home.
6. **Check from a phone on mobile data:** `https://songs.yourname.synology.me` must be refused, and `yourname.synology.me` with `:5000` and `:5001`
   must not answer. If your router hides where visitors come from, everyone looks like home and the page opens: then close port 443, or
   ask for help before you go on.
7. At home, open `https://songs.yourname.synology.me` and create your account with the set-up code.
8. Under your name > **People**, add someone and send them their code. It is shown once. Codes do nothing until TempoDojo is connected.

> Not checked yet: whether DSM renews the certificate with every port closed. Look at its date under **Security > Certificate** after two
> months.

### Without a password

With `STEM_SIGN_IN=off` in `.env`, and the project built again, the web app opens without signing in. It then answers only at home: to devices
in your home network, or that come from your own internet address. Everyone else gets "This only opens at home", even if the access control
profile is missing one day. This needs the header `X-Real-IP` from step 1; without it, nobody gets in.

Only do this if you trust everyone on your Wi-Fi, guests included. Anyone there can delete songs, see who has which song, and make or end
codes. The same goes for whoever controls the Cloudflare account, as the tunnel ends inside your home. People in TempoDojo still need their codes.

To have a password again, put `on` back. If you never chose one, run `python -m stemapp.nas owner-link` in the terminal of `app` and open
the link it shows.

## 4. The PC

You need Docker Desktop and a current NVIDIA driver. In Docker Desktop, turn on **Settings > General > Start Docker Desktop when
you sign in**: the worker starts with it.

1. Make its key: in Container Manager, open the terminal of the container `app` and run `python -m stemapp.nas new-worker-key`. It is shown once.
2. On the PC, in `deploy\pc`: copy `.env.example` to `.env` and fill in the address and the key.
3. In the same folder:

   ```powershell
   docker compose up -d
   ```

   The first time downloads several GB. To build it on the PC instead, run `docker compose up -d --build`.
4. Restart the PC, sign in to Windows, and add a song from your phone.

The worker comes back by itself after a crash. After the PC restarts, someone has to sign in to Windows first, because Docker Desktop
only runs then. Its log: `docker compose logs -f`. To stop it: `docker compose down`.

## 5. Moving your songs

1. On the PC: `uv run python -m stemapp.worker.export E:\stem-ai-library E:\for-the-nas`
2. Copy the folders inside `E:\for-the-nas` into `import` in the folder `practice-player-data` on the NAS.
3. They appear in the app within a minute or two, with your settings. The library on the PC is never changed.

## Later

- **Update by hand:** on the NAS, in Container Manager, get the new `latest` image and **Project > Build**. Build alone keeps the image that is
  already there; a full commit id as `STEM_TAG` always fetches that version. On the PC, in `deploy\pc`:
  `docker compose pull; docker compose up -d`. If the two don't match, songs show "The PC needs updating" and nothing is lost.
- **Go back:** on GitHub, open the release before and copy its full commit id. Put it in `.env` as `STEM_TAG`, then **Project > Build**.
  STEM stays on it until you put `latest` back. If it then says that the database is newer, tell whoever maintains this.
- **New worker key** (if the PC is lost): repeat step 4. The old key stops working at once.
- **Forgot your own password:** in the container's terminal, `python -m stemapp.nas owner-link`.
- **Back up** the folder `practice-player-data`. `backup\app.db` is a copy of the accounts and settings made every day.
- **Restore:** stop the project, put the folder back, copy `backup\app.db` over `app.db`, and start.
- **Another address:** change `STEM_ADDRESS` in `.env` and build the project again, then the reverse proxy rule and the worker's address. Everyone signs in again.
- **Undo everything:** remove the reverse proxy rule, then the project. Leave the router's rules that other apps need.
