# Handoff: STEM stage 4, TempoDojo itself

**Deliverable of the next session:** a plan for stage 4 (`2026-…-stem-04-tempodojo.md`), approved by the user. Not the code.

**Read first:** the sections "TempoDojo", "App API", "What the test showed" and "Testing" of `../specs/2026-12-25-stem-youtube-songs-design.md`. The user has approved that design and was happy with the test page. Don't ask about it again.

## What is there (stages 1–3, merged)

- `/api/stem/…` on TempoDojo → `functions/api/stem/[[path]].ts` → `apps/stem-gateway` → tunnel → NAS. Routes are listed in `gateway.ts`; the answers in `stem/server/stemapp/nas/routes_app.py`.
- The pass is a cookie the page can't see. `POST activate {code, label}` answers `{name}`; `GET me` tells whether the device is active.
- A piece is 5 s of one part as `.m4a`: `songs/{id}/{part}/{0000}.m4a`. Parts: vocals, drums, bass, guitar, piano, other. A 5-minute song is up to 360 pieces.
- `shift` says how much earlier everything comes in the split than in the entry's video.

## What it touches in TempoDojo

- `apps/studio-web/src/songs/`: `AddYoutubeSheet`, `SongsScreen`, `YoutubePlayerScreen`, `useSongs`; `src/settings/` for the code.
- `libs/adapters/youtube/src/video-player.ts` holds the `VideoPlayer` interface that the new adapter should offer. `libs/adapters/storage/src/song-repository.ts` for the song record and backups.
- The audio engine to copy, with tests and licence: `stem/web/src/audio`.

## Learned on the way

- **401** "no longer active": really signed out. **502** "can't be reached": may be the NAS, or keys that don't fit, or a new database on the NAS that no longer knows old passes. So always offer to enter a code, also on a 502.
- The gateway gives up after 20 s without an answer, but not on a piece that stalls halfway. The player needs its own limit for each piece.
- Check that an answer is JSON. Over Cloudflare's daily limit, Pages might answer with the app's own page (not verified).
- Each new version takes STEM away for about 20 s. Retry quietly.
- Previews of TempoDojo have no link to STEM and always get 502. For development, `gateway.fetch` and `onRequest` run in Node against `python -m stemapp.nas` on the PC.
- Two `YoutubePlayerScreen` tests fail only when the PC is busy. That is older than STEM.
- Smaller points left open: removing a person doesn't cancel their waiting songs; two videos of one recording each show all plays.

## Not live yet

At the time of writing the two keys and the binding at Cloudflare, the splitting program on the PC and an update of the NAS were still to do. Planning doesn't need them; trying it on a phone does. Ask the user where these stand.
