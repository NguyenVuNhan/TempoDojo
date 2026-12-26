# STEM: play YouTube songs without the drums

Status: both open questions answered on 2026-12-25; no other changes asked for. **(my call)** marks the writer's choices, which the user can overrule.

## Why

The drummer finds a song on YouTube and wants to play along with the drums taken out while watching the video. The stem-ai project ("Practice player") already splits songs on the user's PC and keeps them on their Synology. This brings it into TempoDojo for the user and a few people they invite.

It succeeds when someone with a code pastes a link, waits for the split, and plays the whole song at the kit with the drums off and the picture in time.

## Goals

1. stem-ai moves into this repository. Its web app stays and becomes the STEM admin site.
2. With an activation code, a YouTube link added in TempoDojo is split and plays without the drums.
3. Without a code, TempoDojo works as it does today.
4. The admin site shows who split which songs and how often they use them.

## Non-goals

- Uploading audio files from TempoDojo. STEM comes only through YouTube links.
- Turning off parts other than drums, a click that follows the song, or playing split songs offline. More features will be asked for later.
- Sharing songs or lists between people, or syncing loops and sections between a person's devices.
- Public sign-up, payment, or an admin site reachable from the internet.

## Failure, even if it works

- Someone without a valid code gets any song, song list or admin page.
- One person can tell what another person has added.
- The picture is visibly out of time with the sound.
- Practising a finished song depends on the PC.
- TempoDojo's metronome, ladder or other songs break because STEM is unreachable.

## Decided with the user

1. The use is the same as stem-ai's: practise along with a YouTube video, without its drums.
2. The admin site is hosted on the Synology and reachable only inside the home network.
3. The admin site creates activation codes and shows who splits songs and how often each person uses them.
4. TempoDojo has no STEM feature without a code.
5. TempoDojo stays on Cloudflare. Its Cloudflare backend streams from the Synology.
6. Each person sees only the songs they added. An existing split is reused behind the scenes.
7. stem-ai's code may become public with this repository.
8. There is no domain in the user's Cloudflare account.
9. The picture is the normal YouTube player, muted, and the sound is the split audio. The user tried or reviewed a test of this and is happy with it.

## How it fits together

```
Phone ── TempoDojo on Cloudflare ── Cloudflare backend ── Tunnel ── STEM app API ┐
                    └── picture: YouTube player, muted                          ├─ NAS service, songs, database
Home network only ───────────────────────────────── admin site and admin API ───┘
                                                     PC worker (splits) ── contacts the NAS over the home network
```

- The NAS service gets a second listener on its own port with only the app API. The tunnel connector can reach that port and nothing else. The admin site, admin API and worker API stay on the existing port. **(my call)**
- The connector dials out, so no router port is opened for STEM. Any existing port forward to the admin site must be closed.
- The admin site still needs HTTPS because its sign-in cookies require it. Keep the DSM reverse proxy and certificate, and make its name resolve to the Synology inside the home network. The plan must verify certificate renewal without an open port.
- The PC worker keeps contacting the NAS, never the other way round.

## The move

- Import stem-ai as `stem/`, keeping its inner layout (`server`, `web`, `deploy`, `docs`) and its own lock files, outside the npm workspaces. **(my call)** Its paths, Docker files and tests then keep working.
- Take it from stem-ai's `main` at an agreed commit. That project is still changing: automatic deployment landed on 2026-12-25. Finish or drop its open branches first, then stop work there.
- Import without history, because this repository is public. Search the files for private details first.
- The updaters refuse a repository that isn't private. That check has to go; they still insist on this exact repository, a matching commit and checksum.
- The container image stays at its current private address, so going back to an older build keeps working. **(my call)**
- Its CI workflow moves to this repository's `.github/workflows`, runs only when `stem/` changes, and works from `master`.
- Both machines update themselves from the old repository's releases (`REPOSITORY` and `IMAGE` in `deploy/release.py`; build 8 is the latest). Build numbers must keep rising across the move, and both machines must be switched over deliberately. The old repository stays until they run a release from here.
- After the move, anyone who can push to `master` can run code on the Synology and the PC.
- Database changes follow stem-ai's rule: raise `NEWEST_SCHEMA` one release before `SCHEMA`.

## Codes and people

- The admin creates a person by name and gets a code to send them. The code is random with at least 80 bits, grouped so it can be typed. It is shown once and stored only as a hash. **(my call)**
- One code belongs to one person and activates up to 5 devices. **(my call)** An installed app and the browser on the same iPad count as two.
- The admin can switch a person off, make a new code (which signs out all their devices), and remove a single device. This takes effect on the next request.
- Wrong codes are slowed down with the existing sign-in throttling.
- Only the owner signs in to the admin site. The existing join links for other people go away. **(my call)** The owner's current songs stay, and the owner makes a code for themselves too.

**On the device:** entering a code returns a device pass, kept in an `HttpOnly`, `Secure`, `SameSite=Strict` cookie on TempoDojo's address. The pass is signed. The Cloudflare backend rejects a missing or wrongly signed pass without contacting the Synology. The Synology checks every request again, including whether the person is switched off and has the song. **(my call)**

## Cloudflare backend

- Pages Functions under `/api/stem/`. They pass on only the listed app API routes, never cookies from or headers about the Synology, and answer with a plain "STEM can't be reached" when it is off.
- State-changing requests must come from TempoDojo's own origin.
- The Worker adds a secret that the Synology checks. It is set in Cloudflare and never sent to the browser.
- There is no domain, so the function calls a small Worker through a service binding, and that Worker reaches the tunnel through Workers VPC, which needs no public address. The Worker has no public address either.
- Workers VPC is in beta, free for now on every plan, with no price announced for later. It needs `cloudflared` 2025.7.0 or later and outgoing UDP port 7844. A trial on 2026-12-25 proved that audio pieces stream through it. If it ever stops being an option, the fallback is a cheap domain with a tunnel address protected by Cloudflare Access.
- What the trial showed, on the free plan and without a payment method: 1,080 pieces of 100 kB, 6 at a time, took 0.18 s each inside Cloudflare, none over 0.4 s. A whole five-minute song (360 pieces) arrived without a wrong byte. Slow answers are passed on as they come, and one that breaks off ends in an error instead of looking complete. With the tunnel or the NAS service off, the call fails within 5 s. Not found out: whether a call through the service binding counts twice towards the daily 100,000.
- Song pieces are not cached at Cloudflare and are not stored by the service worker, whose page fallback must skip `/api/`.
- Free plan: 100,000 requests a day. A song is about 280 to 380 pieces, so roughly 260 full song loads a day. When the limit is hit, STEM songs show the "can't be reached" message. The rest of the app is static and unaffected.

## App API

| Request | Does |
|---|---|
| `POST activate` | Exchanges a code for a device pass |
| `GET me` | The person's name, or that the device is no longer active |
| `POST deactivate` | Forgets this device |
| `POST songs` `{link}` | Adds the video to the person's list and returns its id and state |
| `GET songs/{id}` | State and progress; when ready also length, piece count and start offset |
| `DELETE songs/{id}` | Takes it off the person's list |
| `GET songs/{id}/{part}/{piece}` | One compact audio piece |
| `POST songs/{id}/used` | Playing started |

- Ids are per person, so an id reveals nothing about shared splits. A song that isn't on the caller's list answers the same as one that doesn't exist.
- Answers never include another person's title, name or "same recording" message.
- Each person may have 5 songs waiting at once. **(my call)**

## Splitting once

- A person's song is an entry that points to a shared split. Title, loops, sections and speed stay in TempoDojo on the device.
- **Same video:** the entry points to the existing split and is ready at once. If that split failed, adding it again retries it.
- **Different video, same recording:** the PC still has to download it to compare. The NAS then points the entry to the existing split without asking. Today's "Split anyway" question remains only in the admin site.
- Recognised recordings may start up to 20 seconds apart, so the worker also reports how much later or earlier the video starts. The entry stores this and the player applies it. Without a reliable value the video is split on its own.
- Songs added from TempoDojo download sound only, because the picture comes from YouTube. **(my call)** Songs added in the admin site keep their video as now.
- Removing a song from a list never deletes the split. Only the admin site does that, and it says who still has it.

## Usage in the admin site

- **People:** name, active or off, devices, songs split, songs played in the last 7 and 30 days, last used.
- **One person:** their songs with date added, state, times played and last played.
- **Songs:** every split, who has it, and its size.
- One play counts when the song starts playing. Starting it again within 30 minutes counts as the same play. **(my call)** No loops, speeds or minutes are recorded.
- The activation screen says so: "The person who gave you this code can see which songs you split and how often you play them."
- The existing song list, player and tools stay as they are.

## TempoDojo

### Turning it on
- The settings area that holds Backup gets an "Activation code" row that doesn't describe STEM. **(my call)** This is the only visible trace without a code.
- When active, it shows the person's name and "Turn off on this device".

### Adding a song
- With a code, "Add YouTube link" always splits the song. **(my call)** There is no extra switch.
- The song appears straight away and can be played as a normal YouTube song while it waits. Its row shows Waiting, Downloading, Splitting with a percentage, or Failed with the reason and Try again.
- If the PC is off, the row says it is waiting for the PC.
- YouTube songs added earlier get a "Take out the drums" action.

### Playing
- The existing YouTube screen stays, with its speeds, A–B loop, sections, trainer, count-in and practice log. A **Drums** switch and **Fill screen** are added. Drums start off, and the choice is remembered per song. **(my call)**
- The split audio is the clock and the picture follows it. The picture starts first and the sound joins once it moves, so an advert only delays the start. If the picture hasn't started after 3 seconds, "Start without the video" appears.
- Loops are seamless in the sound. The picture may take about half a second to catch up.
- Slowing down keeps the pitch, using stem-ai's stretcher. Speeds are limited to those YouTube offers.
- If YouTube refuses the video, the song still plays with sound only and says so.
- Controls sit beside or below the video, never over it. Fill screen uses the whole app window, since iPhones don't allow real fullscreen here.
- If STEM is unreachable or the code was switched off, the song opens as a normal YouTube song with a short message.

### Structure
- A new adapter library offers the split song through the existing `VideoPlayer` interface, extended only where needed, so the screen changes little. The audio engine is copied from `stem/web/src/audio` with its tests and licence. It holds only a few pieces in memory at a time. **(my call)**
- The song record gains an optional STEM part (id, drums on or off). Old songs and backups must load unchanged.
- A device pass is never in a backup. If a restored or second device opens a song that isn't on the person's list, the app adds the link again by itself, which is ready at once.
- `apps/studio-web/PRODUCT.md` says there are no accounts, no backend and no surveillance. Update it: STEM is the one optional exception, and what is recorded is stated when activating.

## What the test showed

A throwaway page was measured in Chrome on the PC with one song. It has not been measured by the writer on an iPhone.

- At 100% the picture was typically 45 to 70 ms from the sound, and at 75% about 20 ms.
- At a loop's jump back, one reading showed the picture still at the loop's end; the next, half a second later, was back within about 60 ms.
- A video from a music label was refused on a bare network address but played on a normal web address and on localhost.

Target: within 100 ms typically at 100% on the user's iPhone. **(my call)**

## Testing

- App API: no pass, forged pass, switched-off person, another person's id, and every admin and worker route refused on the app port.
- Reuse: same link, same recording with a shifted start, failed split, removal while another person still has the song.
- Cloudflare backend: only listed routes pass, secrets never reach the browser, the Synology being off.
- Player: with a fake clock and fake video, for start, advert delay, drift, loop, speed, refused video and lost connection.
- stem-ai's own tests keep passing after the move.
- On devices: iPhone, iPad and Android at the kit, away from the home network.

## Order of work

1. **Move:** import, CI, releases, and switching both machines. Nothing else changes.
2. **People and private lists:** codes, app API, reuse, usage pages.
3. **Cloudflare link:** tunnel and backend, checked from a phone off the home network.
4. **TempoDojo:** activation, adding, playing.

Each stage gets its own plan and works on its own.

## Good to know

- Cloudflare's terms restrict serving video and a disproportionate share of audio through its normal service without a suitable paid service. No video goes through it here. The audio does, in small amounts; the terms don't say how this set-up is treated.
- YouTube's terms don't allow downloading unless YouTube or the rights holder permits it. Inviting others widens that. It is for the user to judge.
