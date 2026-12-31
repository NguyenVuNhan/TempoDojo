# Speed track and quick speeds: building plan

Design: `../specs/2026-12-31-speed-track-design.md` ("the design"). Page that behaves as wanted: `../specs/assets/2026-12-31-speed-track.html` ("the page"). On 31 December the owner said yes to all recommendations (all songs together; 100 % is not one of the four; two brackets on the same track): build it as on the page.

**Goal:** any speed from 50 to 150 % by finger, and the four speeds used most in one tap.

## Rules for every step

- One worker session, own worktree, own branch. If something is missing or contradicts the code, stop and report. Numbers and words are those of the design.
- New tests first, seen failing, then the code. Do not change old tests; list those that fail on purpose. Step 6 changes them.
- No new packages. No database version: the use of speeds is one row in `kv`.
- Check: `npx nx run-many -t test lint typecheck`.

## Order, and the running work

| Step | Branch | Who | Waits for |
|---|---|---|---|
| 1 Sums | `feat/speed-core` | Gemini Helium, high | nothing |
| 2 Players tell the truth | `feat/speed-players` | Codex Astra, medium | nothing |
| 3 Remembering | `feat/speed-use` | Gemini Helium, high | 1 |
| 4 Track and panel | `feat/speed-panel` | Gemini Neon, high | 1 |
| 5 Into the three screens | `feat/speed-screens` | Gemini Neon, high | 2, 3, 4 **and `feat/fullscreen-touch` merged** |
| 6 Old tests, browser, texts | `test/speed-screens` | Codex Astra, medium | 5 |

`feat/fullscreen-touch` changes `FillBar.tsx` and much of `YoutubePlayerScreen.tsx`. Steps 1 to 4 touch neither. Step 5 never touches `FillBar.tsx`, because fullscreen opens the same Speed sheet, and in `YoutubePlayerScreen.tsx` only the speed parts named below. All of it needs `feat/own-audio-files` on master.

## Step 1: sums

New `libs/core/songlab/src/speed.ts` and `speed.spec.ts`, exported from `index.ts`. No React, no clock of its own.

```ts
export const SPEED_MIN = 50, SPEED_MAX = 150, SPEED_MARKS = [50, 75, 100, 125, 150];
/** fine: our own sound. five: YouTube in the picture. listed: this device refuses steps of 5. */
export type SpeedSteps = 'fine' | 'five' | 'listed';
export function speedStops(steps: SpeedSteps): number[];           // where the finger stops: 5s, or the marks
export function padStep(steps: SpeedSteps): 1 | 5 | 25;
export function snapSpeed(raw: number, steps: SpeedSteps): number; // 96 to 104 is 100
export function nextSpeed(now: number, dir: 1 | -1, steps: SpeedSteps): number; // from 200 down is 150
export function trainerFor(t: LoopTrainer, steps: SpeedSteps): LoopTrainer; // rounds start, target, step

export type SpeedUse = Record<string, { sec: number; at: number }>; // key: percent, a multiple of 5
export const USE_AFTER_SEC = 10, HALF_LIFE_MS = 14 * 86_400_000;
export function addUse(use: SpeedUse, percent: number, sec: number, now: number): SpeedUse; // ignores 100 and outside 50-150
export function quickSpeeds(use: SpeedUse, steps: SpeedSteps, now: number): number[]; // always 4, ascending, never 100
```

Ties in `quickSpeeds`: the slower speed first. `listed` fills with 50, 75, 125, 150.

**Tests:** 95.9, 96, 104, 104.1; ends; each `nextSpeed` from 83, 100, 25, 200; an old trainer 50/100/25 and 60/100/5; empty use gives 60 70 80 90; one entry of 85 gives 70 80 85 90; 83 and 87 add up at 85; old time fades below new time; a damaged row (text, NaN, below 0) is ignored.
**Done when** these pass and no old test changed.

## Step 2: players tell the truth

- `libs/adapters/youtube/src/video-player.ts`: `rate?(): number` and `onRate?(cb: (rate: number) => void): () => void`, "The speed the player says it plays. Fires on every change, also one nobody asked for."
- `youtube-player.ts`: `getPlaybackRate` and the event `onPlaybackRateChange`.
- `split-player.ts`: passes both on. The sound is what is heard: if the picture still reports another speed 500 ms after it was asked, the sound takes the picture's speed and `onRate` fires. A failed picture never changes the sound.
- `rates()` stays as it is.

**Tests:** event passed on, stopped after `destroy`; `rate()` before ready is 1; split: normal change, refused change, failed picture, hidden picture (drum sheet shown: do not wait for it).
**Done when** these pass and no old test changed.

## Step 3: remembering

New `apps/studio-web/src/songs/useSpeedUse.ts` and spec. `kv` key `speed-use`.

```ts
export function useSpeedUse(kv: KvRepository | undefined, now: {
  playing: boolean;   // sounding: false during a count-in, loading or holding the handle
  percent: number;    // what really plays
  counts: boolean;    // false while the trainer or "correct by ear" sets the speed
}): { quick: (steps: SpeedSteps) => number[] };
```

After 10 seconds at one speed it adds those 10, then the rest as it goes. It writes at most every 10 seconds, on pause and on leaving. Reading again before each write keeps two tabs from losing much. A failed read or write is silent and never disturbs playing.

**Tests** with a false clock: 9.9 s nothing, 10 s counted; a pause keeps, a change restarts; trainer, 100 % and 175 % never; unmount writes; broken storage still gives 60 70 80 90; a backup made and restored neither holds nor changes the row.
**Done when** these pass and no old test changed.

## Step 4: track and panel

New in `apps/studio-web/src/songs/`: `SpeedTrack.tsx`, `SpeedPanel.tsx`, `speed-panel.css`, two specs. Take sizes, places and pointer rules from the page.

```ts
interface SpeedTrackProps {
  steps: SpeedSteps;
  now: number;                                            // what plays
  range: { start: number; target: number } | null;        // two brackets instead of the handle
  disabled?: boolean;
  bpm: number | null;                                     // at 100 %, for the spoken value
  onSlide: (which: 'speed' | 'start' | 'target', percent: number) => void;  // each step under the finger
  onDone: (which: 'speed' | 'start' | 'target', percent: number) => void;   // let go, tap or key
  onCancel: () => void;
}
interface SpeedPanelProps {
  steps: SpeedSteps; now: number; bpm: number | null; ready: boolean;
  quick: () => number[];                                  // called once, when the panel appears
  trainer: LoopTrainer | null; running: boolean; pass: number; hint?: string;
  onSlide: (percent: number) => void; onSpeed: (percent: number) => void; onCancel: () => void;
  onTrainer: (t: LoopTrainer | null) => void;
  children?: ReactNode;                                   // Guitar Pro's tap button, between buttons and trainer
}
```

- `role="slider"`, 50 to 150, value text "85 %, 102 BPM". A speed outside is shown and spoken as it is, with the handle at the end.
- Pads and quick buttons use `aria-disabled`, so the focus stays. The lit quick button has `aria-pressed`.
- While a bracket moves, only the last value is given to `onTrainer`, on letting go.
- Step and passes keep the number fields; for `five` the step is a list of 5, 10, 15, 20, 25.

**Tests:** slide, tap on line and number, catch at 100, a small shake, vertical scroll, cancel, second finger ignored, all keys, brackets cross, buttons keep value and place while `quick` would change, 25 % and 200 % shown.
**Done when** these pass and no old test changed.

## Step 5: into the three screens

- `app.tsx`: give `kv` to the three song screens, as the PDF screen has it.
- `AudioPlayerScreen.tsx`, `GpPlayerScreen.tsx`: `SpeedPanel` in the Speed sheet, `steps="fine"`. `nudge` uses `nextSpeed`. Sliding sets the player, `onSpeed` saves `lastPercent`. The tap button of Guitar Pro stays; its result goes into 50 to 150.
- `YoutubePlayerScreen.tsx`, only: `pickAllowedRate`, `shownTrainer`, `effectiveRate`, `allowedRates`, `nudgeRate`, the bpm of the count-in, the Speed sheet. `steps` is `five`. The number shown comes from `onRate`; a player without it shows what was set. If 500 ms after a change `rate()` still differs from a speed that is not one of YouTube's 8, `steps` becomes `listed` for this visit, with the hint from the page.
- Opening an old song passes its stored speed on unchanged. Nothing is saved until the drummer changes something.
- A running count-in gets `engine.update` with the new bpm.
- Remove `RateSelect`, `DEFAULT_RATE_TRAINER`, `youtubeTrainer`, `snapYoutubeRate` and `.speed-rates` once nothing uses them.

**Tests** per screen: slide is heard, saved once on letting go; the sheet's four, a tap on one; head BPM, song bar and "Clean at" show the same speed; trainer passes 70, 75, 80; YouTube answering another speed shows that one; refusing leads to `listed`; stored 25, 60, 175 and 200 open as they are; a best of 100 stays 100.
**Done when** new tests pass and failing old ones are listed with the reason.

## Step 6: old tests, browser, texts

- Old tests that follow the old rule: in `YoutubePlayerScreen.spec.tsx` "offers only the speeds the video allows" and "the trainer only names speeds the video has"; in `GpPlayerScreen.spec.tsx` "nudges within 25–150 %" and the pad tests; in `AudioPlayerScreen.spec.tsx` "one-percent steps within the audio limits"; in `songlab.spec.ts` those of removed functions. Each change follows a sentence of the design.
- Real Chrome with touch at 390 x 844, 667 x 375, 844 x 390 and 1280 x 720: YouTube, STEM, own recording, Guitar Pro, fullscreen. STEM at 85 %: the picture jumps no more often than at 75 %. Look at the pictures.
- `DESIGN.md`: the Speed sheet in Layout, the track in Components.
- **Then the owner tries it on a phone, before the merge:** YouTube at 85 %, and our sound at 50 %.

**Done when** all tests, lint and typecheck pass and the owner has said yes.

## Going back

No stored data changes shape. With step 5 taken out, the old screens read every speed again; YouTube then rounds 85 to 75, as it did with such values before.
