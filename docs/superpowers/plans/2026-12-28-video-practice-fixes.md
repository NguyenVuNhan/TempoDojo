# Video practice: eight fixes from the owner

**Approved on 2026-12-28.** Pictures: `../specs/assets/2026-12-28-video-practice.png` (points 1–3, 7, 8) and `../specs/assets/2026-12-28-video-practice-fullscreen.png` (points 4–6, replaces the fullscreen part of the first).

| # | The owner asked | What we build | Step |
|---|---|---|---|
| 1 | Title and BPM fill themselves in after adding a video with a code | Title from YouTube when the link is pasted; BPM from the beats STEM finds | 1–4 |
| 2 | Drums takes too much space, swap it with Play | Play gets the wide row, Drums a small button below | 5 |
| 3 | A loop can't be removed | ✕ next to A and B | 5 |
| 4 | Fullscreen: turn the video, fill the screen | The page turns sideways, the video takes the full height | 8 |
| 5 | Fullscreen buttons smaller, icons, over the video | Quiet icons in the strips beside the video | 8 |
| 6 | A button for all settings; Play, Loop and Drums stay | "All settings" sheet | 8 |
| 7 | Volumes of the parts | Sounds sheet | 2, 6, 7 |
| 8 | Metronome | Click on the song's own beats | 1, 2, 7 |

## Decided

- **Nothing may lie on top of YouTube's player.** YouTube forbids it, also for its edges. The count before the music does so today and moves next to the video (step 5).
- **Beats travel inside the song answer**, so the gateway on Cloudflare doesn't change. An older STEM doesn't send them: then there is no Click button and no BPM, and nothing breaks.
- **A BPM that a person typed or tapped is never replaced.** Only an empty one is filled.
- **Click only for songs with beats.** Other videos keep the count-in.
- Without a code, only the title, the loop's ✕ and the count's new place change.
- Guitar Pro songs keep their row of controls.

## For every builder

- Do only your step and write only the files it lists. No design choices: if something is missing or contradicts the code, stop and report it.
- Write the tests first, in the new files named. Never change an existing test; if one fails because of this plan, report its name.
- TypeScript is strict: no `any`, no unused names. Style as in the files around. A comment only says what the code can't.
- English only. Use the texts exactly as given, with `'` and `…`.
- Every control is at least 48 px in both directions, also when its icon is small. State never rests on colour alone. No animation except where a step says so, and none under `prefers-reduced-motion`.
- Icon buttons have an `aria-label`; switches use `aria-pressed`. Icons are inline SVG, 24 × 24, `aria-hidden`, stroke `currentColor` 2, like those in the files around.
- Never log or store a code. Never deploy, push, or use real STEM keys.
- One test file: `npx vitest run --config apps/studio-web/vite.config.mts <name>` or `--config libs/adapters/stem-player/vitest.config.mts <name>`. The computer is short of memory: one run at a time. The library's types: `npx nx typecheck <project>`.

## Order

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Beats in the answer | `feat/video-song-beats` | Codex Astra | – |
| 2 Levels and click in the player | `feat/video-split-mix` | Gemini Neon | – |
| 3 Title from YouTube | `feat/video-title` | Gemini Helium | – |
| 4 BPM and title from STEM | `feat/video-fill-bpm` | Gemini Neon | 2 |
| 5 Controls, loop ✕, count | `feat/video-controls` | Gemini Neon | – |
| 6 Sounds sheet | `feat/video-sounds-sheet` | Gemini Helium | 2 |
| 7 Click and sounds on the page | `feat/video-click` | Gemini Neon | 4, 5, 6 |
| 8 Fullscreen | `feat/video-fullscreen` | Gemini Neon | 7 |
| 9 Old tests, whole check | `test/video-old-tests` | Codex Astra | 8 |
| 10 Release | – | coordinator, owner | 9 |

## Shared interfaces

Step 2 creates these; later steps only use them.

```ts
// libs/adapters/stem-player/src/contract.ts
export interface StemSong {
  // …as today, plus:
  /** Seconds in the split, and 1 on the first beat of a bar. Missing from an older STEM. */
  beats?: [t: number, down: 0 | 1][];
}
export interface SplitPlayer extends VideoPlayer {
  // …as today, plus:
  /** 0–100 for each part; a missing part is 100. Drums stay silent while drums are off. */
  setLevels(levels: SongLevels): void;
  /** 0–100; 0 is off. Does nothing for a song without beats. */
  setClick(volume: number): void;
}

// libs/core/songlab/src/types.ts
export type SongPart = 'vocals' | 'drums' | 'bass' | 'guitar' | 'piano' | 'other';
export type SongLevels = Partial<Record<SongPart, number>>;
export interface SongMix { levels: SongLevels; click: boolean; clickLevel: number }
export interface Song {
  // …as today, plus:
  /** Volumes and click of a split song. Missing: every part 100, click off at 60. */
  mix?: SongMix | null;
}
export const DEFAULT_MIX: SongMix; // { levels: {}, click: false, clickLevel: 60 }

// libs/adapters/stem-player/src/song-bpm.ts, exported from index.ts
/** Whole beats per minute at full speed, from the middle one of all gaps; null under 8 beats or outside 30–300. */
export function songBpm(beats: StemSong['beats']): number | null;
```

## 1. Beats in the answer

Files: `stem/server/stemapp/nas/routes_app.py`, `stem/server/stemapp/nas/library.py`, new `stem/server/tests/nas/test_app_beats.py`.

- `shown` adds `beats`: for a ready song `[[t, down], …]` in order, `t` in seconds with 3 decimals, `down` 0 or 1; otherwise `[]`. They are the same repaired beats the admin site plays (`repair_beats`). A new method of `Library` reads them without the peaks.
- A missing or unreadable `beats.json` gives `[]`, never an error. Reading files doesn't block the queue's lock longer than reading `song.json` does today. Repeated asking for the same unchanged song doesn't repair again (a small cache keyed by song and the file's time and size, at most 32 songs).
- No other person's data, as today.

Tests: ready, waiting, failed; missing and broken file; edited beats show after the edit; the cache notices a change; the shape after `json`.

**Done when:** new tests, `test_app_api.py` and `test_library.py` pass.

## 2. Levels and click in the player

Files: `libs/core/songlab/src/types.ts`, `libs/adapters/stem-player/src/contract.ts`, `sound-engine.ts`, `split-player.ts`, `test-fakes.ts`, `index.ts`, new `song-bpm.ts`, new `song-bpm.test.ts`, new `split-mix.test.ts`, and any fake of `SplitPlayer` in `apps/studio-web` that no longer fits its type (add the two methods only).

- The interfaces above. `SoundEngine` also picks `setBeats` and `setClick`.
- The engine takes gains and click volume from 0 to 1. Level `n` is `(n / 100) ** 2`, so the slider feels even; the click the same.
- Levels, drums and click set before the sound is open apply when it opens. `setBeats` is called once when it opens, with the song's own times: the engine works in times of the split, not the video.
- `setDrums` keeps meaning what it means: off is silent, on is the drums' level.
- Values outside 0–100 or not finite are clamped or read as 100 (click: 0).

Tests: each rule; `songBpm` for steady, slightly uneven, missing-beat, too short and empty lists.

**Done when:** new tests and all existing tests of `stem-player` and `core-songlab` pass, and `studio-web` typechecks.

## 3. Title from YouTube

Files: new `apps/studio-web/src/songs/video-title.ts`, `apps/studio-web/src/songs/AddYoutubeSheet.tsx`, `apps/studio-web/src/songs/SongsScreen.tsx` (one prop), new `apps/studio-web/src/songs/video-title.spec.ts`, new `apps/studio-web/src/songs/AddYoutubeSheet.title.spec.tsx`.

```ts
/** The video's own title, or null: unknown, private, offline or slower than 6 s. Never rejects. */
export function videoTitle(youtubeId: string, ask?: typeof fetch, signal?: AbortSignal): Promise<string | null>;
```

- Asks `https://www.youtube.com/oembed?format=json&url=` + the encoded watch address, `credentials: 'omit'`, no other data. `title` is trimmed and cut to 200 characters.
- The sheet asks once a link with a video id has stood unchanged for 300 ms, and again for another id. While asking, the title field's placeholder is `Getting the title…`. The answer fills the field only if the person hasn't typed in it; a title we filled in is replaced when the link changes. A late answer for an earlier link is dropped. Closing stops it.
- Pressing Add before the answer came: the song is added at once with the title as it stands.
- New prop `withStem: boolean` (true when `splits` would ask for a split of a YouTube song). The hint under BPM is then `STEM fills this in when it has finished the song.`; otherwise the text of today.

Tests: every rule with fake timers and a fake `fetch`.

**Done when:** new tests and `SongsScreen.spec.tsx`, `SongsScreen.stem.spec.tsx` pass. Existing tests must not reach the network: the title function comes in as a prop with the real one as default, and in tests without it `fetch` may fail quietly.

## 4. BPM and title from STEM

Files: `apps/studio-web/src/stem/useSplits.ts`, `apps/studio-web/src/stem/StemSongScreen.tsx`, `apps/studio-web/src/songs/useSongs.ts`, `apps/studio-web/src/songs/types.ts`, new `apps/studio-web/src/stem/fill-song.ts`, new `apps/studio-web/src/stem/fill-song.spec.ts`, new `apps/studio-web/src/songs/useSongs.fill.spec.tsx`.

- `StemLibrary` gets `fill(songId: string, found: { title?: string; bpm?: number | null }): Promise<void>`. In one step on the newest stored song it sets `bpm` only if it is null, and `title` only if it is still exactly `YouTube video`. It writes nothing if nothing changes.
- `fill-song.ts`: `foundIn(answer: StemSong)` gives `{ title, bpm: songBpm(answer.beats) }`; STEM's `artist` goes before the title as `Artist - Title` unless the title already contains it.
- `useSplits` calls `fill` for every answer it stores, `StemSongScreen` when a song opens (songs that were ready before this change get their BPM then), before the player is shown, so the page starts with it.
- The open page keeps its own copy of the song and must not write an old `bpm: null` over a filled one: `update` keeps a stored BPM when the page's copy never had one and the person didn't clear it. (Today nothing clears a BPM.)

Tests: fills, never replaces, both orders of arriving, a song removed meanwhile, an older STEM without beats.

**Done when:** new tests and all of `src/stem`, `useSongs*.spec.tsx` pass.

## 5. Controls, loop ✕, count

Files: `apps/studio-web/src/songs/SongBar.tsx`, `apps/studio-web/src/songs/YoutubePlayerScreen.tsx`, `apps/studio-web/src/songs/song-player.css`, new `apps/studio-web/src/songs/SongBar.split.spec.tsx`, new `apps/studio-web/src/songs/YoutubePlayerScreen.loop.spec.tsx`.

- With `onDrums` (split songs), `SongBar` shows two rows: Play over the full width, 64 px high; below it equal buttons, each an icon above its name in 12 px: `Loop`, `Drums`, `Click` (only with the new optional `click?: boolean; onClickTrack?: (on: boolean) => void`), the speed (`100 %` over `Speed`), `Sounds` (only with the new optional `onSounds`), `More` (today's Song options). On is filled green as today plus `aria-pressed`/checked. Six buttons fit 320 px without scrolling. Without `onDrums` nothing changes.
- From 640 px up and in landscape it stays one row, Play first.
- Names and roles that tests use stay: the checkboxes `Loop` and `Drums`, the button `Song options`.
- When A is set, a round ✕ button (`aria-label` "Remove loop") stands after B in the readout, or in the head line where the readout isn't shown. It does what `Clear loop` does, and focus goes to Play. `Clear loop` stays in the options. A loop that is running stops looping and the music goes on.
- The count before the music no longer covers the video: it stands in the readout's place in the same large digits, and beside the head line where there is no readout.

Tests: both layouts, each button, ✕ in every state, the count outside `.yt-video-box` and the page never placing anything over it.

**Done when:** new tests and all `src/songs` tests pass, except ones to report for step 9.

## 6. Sounds sheet

Files: new `apps/studio-web/src/songs/SoundsSheet.tsx`, new `apps/studio-web/src/songs/sounds-sheet.css`, new `apps/studio-web/src/songs/SoundsSheet.spec.tsx`.

```tsx
export interface SoundsSheetProps {
  open: boolean; onClose(): void;
  mix: SongMix; drums: boolean;
  /** False when the song has no beats: the click's row is then replaced by a line of text. */
  hasBeats: boolean;
  /** While a slider moves; not stored yet. */
  onPreview(mix: SongMix): void;
  onChange(mix: SongMix): void;
  onDrums(on: boolean): void;
}
```

- Title `Sounds`. A row for Vocals, Drums, Bass, Guitar, Piano, Other: a mute button, the name, a native range 0–100 in steps of 5, the number. Below a line, `Click` the same way, then `The click follows the song's own beat, also when it is slowed down.` Without beats: `STEM found no beats in this song, so there is no click.` At the end `Reset`, which gives `DEFAULT_MIX` and leaves drums as they are.
- Mute sets 0 and remembers the old level while the sheet is open; unmute gives it back, or 100. For Drums the mute button is the drums switch, and moving its slider above 0 turns drums on. For Click it is the click's switch.
- The range's `aria-valuetext` is `Muted` or `85 %`. The thumb is at least 24 px, its row 48 px.
- `onPreview` on input, `onChange` once on release, key press or button.

**Done when:** new tests pass.

## 7. Click and sounds on the page

Files: `apps/studio-web/src/songs/YoutubePlayerScreen.tsx`, `apps/studio-web/src/stem/StemSongScreen.tsx`, new `apps/studio-web/src/songs/YoutubePlayerScreen.click.spec.tsx`.

- The `split` prop gets `hasBeats: boolean`. Opening the player sets its levels and click from `song.mix`, also after "Try again".
- `Click` and `Sounds` in the bar work and are stored with `persist({ mix })`; previews only reach the player. Drums in the sheet and in the bar are the same switch.
- With a count-in on, the count uses the metronome as today, and the song's click starts with the song.
- Existing fakes without the new methods don't exist after step 2.

**Done when:** new tests and all of `src/songs` and `src/stem` pass, except ones to report.

## 8. Fullscreen

Files: new `apps/studio-web/src/songs/useFillScreen.ts`, new `apps/studio-web/src/songs/FillBar.tsx`, new `apps/studio-web/src/songs/fill-screen.css`, `YoutubePlayerScreen.tsx`, `SongBar.tsx`, `song-player.css` (move the `data-fill` rules out), new `useFillScreen.spec.tsx`, new `FillBar.spec.tsx`.

- **Turning:** on opening, `useFillScreen` asks for the browser's fullscreen and then for `screen.orientation.lock('landscape')`; both may be missing or refused, silently. If the page is still taller than wide, the app's shell is turned by 90° with CSS (`data-turned`), sized `100dvh` × `100dvw`, so the page inside always works as if sideways, sheets included. If the phone itself is turned, the CSS turn goes away. Leaving, Escape, the system's back out of fullscreen and closing the page undo all of it. The video element is never moved or reloaded.
- **Layout:** black. The video is as high as the screen, 16:9, in the middle. The strips left and right are at least 64 px wide plus the safe area; if the screen is too narrow for that, the video gets smaller, never covered. Layout follows `data-fill`/`data-turned`, not media queries about orientation.
- **Left strip:** `Exit fill screen` at the top, `All settings` at the bottom. **Right strip:** Loop, Play, Drums, in the middle. A disabled Loop is dimmer.
- **Quiet:** no boxes, borders, glow or bright green. Icons 24 px (Play 34) in `#8d939b`; on: `#b9c98a` and a 5 px dot below. While playing, 3 s after the last touch or key they dim to `#5f656d` / `#75804f` over 300 ms (at once under reduced motion). Any touch, key or focus brings them back; the first touch on a dimmed button already works. Focus stays clearly visible. Put these four colours in `fill-screen.css` as variables.
- **All settings:** one sheet with Speed and trainer, Click, Sounds, Sections and Song options, each opening what it opens on the normal page. Closing leads back to fullscreen.
- Notices (sound held back, waiting for the video) show at the bottom of the left strip's side as a sheet-like panel **beside** the video if it fits 160 px, otherwise the video makes room; never over it. The count shows in the right strip.

Tests: supported, missing and refused APIs; turned and not; leaving in every way; dimming with fake timers; the buttons' names and states; nothing but the player inside `.yt-video-box`.

**Done when:** new tests pass and the existing fill tests pass or are reported.

## 9. Old tests, whole check

Codex Astra updates the reported tests: changed on purpose → new expectation; app wrong → report. Then everything once, one project at a time, `npx nx run-many -t lint typecheck`, `npx nx build studio-web`, and the STEM server's tests.

Coordinator: pictures at 320, 390 and 844 × 390 with the stand-in STEM (`docs/deploy.md`, "Try STEM on the PC"); listen to the click against a real beat list at 100 % and 50 %; check that the count, notices and strips never overlap the player.

## 10. Release

One pull request into `master`, after the owner's yes: it publishes TempoDojo and updates STEM. Then the owner tries it on the phone: add a video, wait for title and BPM, fullscreen, volumes, click.
