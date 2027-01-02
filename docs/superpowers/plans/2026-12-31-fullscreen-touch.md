# Fullscreen by touch: building plan

Design: `../specs/2026-12-31-fullscreen-touch-design.md`, called "the design". Page that behaves as wanted: `../specs/assets/2026-12-31-fullscreen-touch.html`, called "the page". The owner answered the three questions in the design on 31 December 2026: YouTube's own button for YouTube songs, ours for the rest; a double tap that would leave the loop keeps the loop on and goes to A; letting go of a section name jumps there and loops it. Build it as on the page.

**Goal:** fullscreen reacts to taps like YouTube, and a section is chosen by holding its name.

## Rules for every step

- One worker session, own worktree, own branch from `feat/fullscreen-touch`. That branch starts from **`feat/own-audio-files`**.
- If something is missing or contradicts the code, stop and report. No design choices. Numbers and words are those of the design.
- New tests first, seen failing, then the code. Do not change old tests; list those that fail on purpose. Step 5 changes them.
- Only `transform` and `opacity` move. No new packages. Everything works with `turned`.
- Check: `npx nx test studio-web`, `npx nx test youtube`, `npx nx run-many -t lint typecheck`.

## Order

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Taps and hiding | `feat/fill-taps` | Gemini Helium, high | nothing |
| 2 The dock | `feat/section-dock` | Gemini Neon, high | nothing |
| 3 Both into the fullscreen | `feat/fill-touch-ours` | Gemini Neon, high | 1, 2 |
| 4 YouTube's own button | `feat/fill-touch-youtube` | Gemini Neon, high | 3 |
| 5 Old tests, browser, texts | `test/fill-touch` | Codex Astra, medium | 3, 4 |

1 and 2 touch no common file and can run side by side. Steps 1 to 3 are useful without step 4.

## Step 1: taps and hiding

New `apps/studio-web/src/songs/useFillTouch.ts` and its spec. No screen uses it yet.

```ts
export const HIDE_MS = 3000, DOUBLE_MS = 300, MORE_MS = 650, SKIP_SEC = 10;
export interface FillTouchOptions {
  playing: boolean;
  /** A finger on the bar, an open list, dock or sheet, or a keyboard focus: no hiding by itself. */
  busy: boolean;
  turned: boolean;
  onSkip: (seconds: number) => void; // +10 or -10, once per tap that counts
}
export interface FillTouch {
  shown: boolean;
  show: () => void;
  toggle: () => void;
  /** The sum for the sign; n changes with every tap so that the sign starts again. */
  skipped: { side: -1 | 1; seconds: number; n: number } | null;
  /** For the empty layer over the picture. */
  layer: { onPointerUp: (e: React.PointerEvent) => void };
}
export function useFillTouch(options: FillTouchOptions): FillTouch;
/** Where a skip lands. Outside the loop it is A. */
export function skipTarget(time: number, by: number, duration: number, loop: { a: number; b: number } | null): number;
```

**Tests:** tap shows, tap hides, both at once; hides after 3 s, not while paused or busy; tap hides while paused; two taps on one side give 10 and leave `shown` as before the first tap; 3 and 4 taps give 20 and 30; left then right is no double tap; the middle never skips; sides are right when `turned`; `skipTarget` at start, end, in the loop, past B, before A.
**Done when** these pass and no old test changed.

## Step 2: the dock

New in `apps/studio-web/src/songs/`: `section-dock.ts` (only sums, no React), `SectionDock.tsx`, `section-dock.css`, two specs. The sums are `layout`, `weight`, `push`, `yOf` and `frame` on the page.

```ts
export interface DockLayout { font: number; pitch: number; reach: number; spread: number; top: number; rest: number }
export function dockLayout(height: number, safeTop: number, safeBottom: number, count: number): DockLayout;
export function dockRow(l: DockLayout, index: number, focus: number, swell: number): { y: number; scale: number; weight: number };
export function dockPick(l: DockLayout, y: number, count: number): number;

interface SectionDockProps {
  rows: FillSection[];
  now: FillSection | undefined;
  turned: boolean;
  onOpen: (open: boolean) => void;
  /** The section under the finger, for the light on the bar. */
  onPick: (row: FillSection | null) => void;
  onChoose: (row: FillSection) => void;
  /** A short tap, Enter or Space. */
  onList: (byKeyboard: boolean) => void;
}
```

`SectionDock` draws the name button (`.fill-now`, same label and `aria-expanded` as today) and, while held, the names. Hold 300 ms, slop 8 px. The names are `aria-hidden`; the list stays the way for keyboard and screen reader. Moving does not go through React state: one `requestAnimationFrame` loop writes to refs and ends when the dock closes.

**Tests:** for 1, 7, 12, 18, 26 and 40 rows at 375, 390 and 720 high, every row stays inside for every focus; the row at the finger is the one picked; order never changes; 299 ms opens nothing; moving first opens nothing; letting go chooses once; sliding 150 px away, pointer cancel, Escape and turning the phone choose nothing; a short tap opens the list once; reduced motion has no steps in between; the loop stops after closing and on unmount.
**Done when** these pass and no old test changed.

## Step 3: both into the fullscreen, with our button

- `FillBar.tsx`: use `useFillTouch` in place of the timer and window listeners. `.fill-wake` becomes `.fill-touch`, always there over a picture. Play moves to the middle, 72 px. `SectionDock` replaces the name button. New props: `onSkip(seconds)`, `onPick(row | null)`, `touch: 'ours' | 'youtube' | 'sheet'`. Add the skip sign, the two "10 seconds" buttons and the read-out. J and L skip.
- With `touch="sheet"` nothing lies over the notes: Play stays on the right, hiding stays as today, only the dock is new.
- `LoopTrack.tsx`: new optional prop `lit?: { start: number; end: number } | null`; draws that part 8 px high in lime while `slim`.
- `fill-screen.css`: places, 220 ms in and 160 ms out, reduced motion. Remove `.fill-btn--play + .fill-btn--exit` from own audio files.
- `YoutubePlayerScreen.tsx` and `AudioPlayerScreen.tsx`: `onSkip` ends a running count-in, seeks to `skipTarget(...)`, keeps the loop on, and plays on if it was playing. `busy` is true while `LoopTrack` is held.

**Tests:** in both screens double tap seeks; with a loop past B it lands on A and Loop stays on; during the count-in it plays from the new place; a bracket drag hides nothing; choosing by the dock equals choosing in the list; the drum sheet still jumps on a tapped note; the video box is never remounted.
**Done when** new tests pass and the failing old ones are listed with the reason.

## Step 4: YouTube's own button

- `libs/adapters/youtube/src/video-player.ts`: `onTap?(cb: () => void): () => void`, "A finger went into the picture. Where is not known."
- `youtube-player.ts`: only while someone listens, look every 50 ms whether `document.activeElement` is our iframe. If so, and it did not come there with Tab (a Tab within 200 ms before it is first seen there; it then stays until it leaves), give the focus to a hidden element of ours and call back. Stop when nobody listens and on `destroy`.
- `YoutubePlayerScreen.tsx`: fullscreen also without STEM: the button and `useFillScreen({ enabled })`. `touch` is `'youtube'` then, `'ours'` with STEM, `'sheet'` with the sheet.
- `FillBar.tsx` with `touch="youtube"`: no `.fill-touch`, no Play of ours. A tap on hidden controls shows them at once. A tap that would hide waits 250 ms and is dropped by a play, a pause or a second tap; before the video has ever played it only shows. A play or pause within 700 ms before a tap makes it show.
- YouTube's skip is noticed when two or more taps (650 ms apart at most) left the video where playing cannot have taken it, or, with only one tap noticed, on a jump of more than 6 s that we did not ask for within 2.5 s. It restores the controls and is read out. With a loop the video was in before the first tap: seek to A at once, and again while outside it from 700 ms to 2.5 s after the last tap (6 s at most while the clock only repeats our seek). The loop check keeps off meanwhile. A seek of the person's own ends this.
- `fill-screen.css`: with YouTube, keep 60 px free at the top and `max(60px, 14px + inset)` at the bottom, gradients only at the sides; at 370 px high or less Loop stands beside All settings; with a mouse, 16 px strips at both edges take its movement.
- One constant, `YOUTUBE_TOUCH`, chooses between `'youtube'` and `'ours'` for these songs. If the owner finds on the test page that a phone does not notice taps, it is set to `'ours'`; the worker does not guess which phones that are.

**Tests:** adapter: one call per focus change, none for focus that came with Tab, timer gone after `destroy`. Screen: tap shows and hides; pause shows and stays, in both orders of events; a jump past B goes to A; our own seek is not taken for a skip; a song without STEM can fill the screen.
**Done when** new tests pass, and the page's checks work in the app in real Chrome with touch.

## Step 5: old tests, browser, texts

- Change the old tests that step 3 and 4 listed, mainly `FillBar.spec.tsx`, `FillBar.hide.spec.tsx`, `FillBar.sections.spec.tsx`, `FillSections.spec.tsx`, `YoutubePlayerScreen.fill.spec.tsx`. Each change follows a sentence of the design.
- Real Chrome with touch at 844 x 390, 667 x 375, 390 x 844 and 1280 x 720: YouTube song, split song, drum sheet, own recording; 7 and 26 sections; reduced motion; look at the pictures.
- `DESIGN.md`, part Layout: Play in the middle, tap and double tap, the dock, and the small names far from the finger as an exception to 12 px.
- **Then the owner tries it on a phone, before the merge.** On an iPhone: taps noticed in a YouTube song, upright and sideways.

**Done when** all tests, lint and typecheck pass and the owner has said yes.

## Going back

Step 4 is one commit of its own. Taken out, YouTube songs without STEM have no fullscreen, as today, and the rest keeps working.

## Step 6: the owner’s answers of 1 January 2027

These replace step 4 where they differ. Done on `feat/fill-touch-youtube`, two commits.

- **Loop.** `loop-track.css`: unset brackets show, paler; no drag label in fullscreen. `FillBar` takes `loopText` and `onRemoveLoop`; `loop-words.tsx` holds the page’s words for both screens.
- **Bar.** `YOUTUBE_TOUCH` is gone: `touch` is `'ours'` or `'sheet'`. `data-picture="youtube"` marks a YouTube picture: our layer ends 60 px from top and bottom, and the bottom inset now shifts the whole group. `FillBar` takes `waiting`: no layer and no Play while the screen has not seen the song’s clock move, or sees it stand for 1 s.
- **Kept from step 4,** because the strips still give YouTube taps: the adapter’s `onTap`, the series of taps, the correction of YouTube’s double tap for the loop, and the read-out. A tap only shows the controls.
- **Removed:** the 250 ms wait before hiding, the never-played rule, the mouse strips at the side edges, the layout that kept 60 px free for YouTube’s button, and Loop beside All settings at 370 px.
- **Split songs:** the split player now passes on `onTap`, so a tap in a strip shows our controls; no correction runs for them. Their layer and Play are there from the start, because only our Play can start their sound.

## Step 7 after the Android trial

This supersedes the lowest-edge layout in step 6. Compare the embedded mobile controller and the production recording in Chrome. Test the second tap on a newly revealed rail and the start and standstill states first.

- Restore the production 2 px line, 12 px dot and 14 px brackets. Put the line 38 px up and the row 30 px above it. Give the bar and buttons separate 44 and 48 px targets. Move both with the bottom inset.
- Share the time, section, loop and exit row across video, recording and sheet. Leave the full picture in place. Darken the lower gradient while shown. Check that links receive touches while hidden and the lower group clears the player during a standstill.
- Check 26 sections, A and B, rotation, the small phones and mouse in the trial. Compare the pictures with the owner before merging.
