# STEM stage 4: TempoDojo itself

> **For the coordinator:** run this with the `gemini-execution` skill. A builder gets **"For every builder"**, **"Shared interfaces"** and their own step, nothing else. The coordinator reviews every diff, runs the tests and commits.

**Goal:** Someone with a code adds a YouTube link in TempoDojo, waits for the split, and plays the whole song with the drums off and the picture in time. Without a code nothing changes, except one new row in the settings.

**Architecture:** A new library `@tempodojo/stem-player` holds the audio engine copied from `stem/web/src/audio`, a client for `/api/stem/`, and a player that offers the split song through the existing `VideoPlayer` interface. The song record gets an optional `stem` part. The YouTube screen stays and gets one optional `split` prop. A wrapper around it decides between the split and the normal video.

**Spec:** `docs/superpowers/specs/2026-12-25-stem-youtube-songs-design.md`, sections "TempoDojo", "App API", "What the test showed" and "Testing".

## Questions for the owner

The plan follows the recommendations. Steps 1 to 11 don't depend on them. Question 1 must be answered before step 16, question 2 before step 12, question 3 before step 15.

1. **May the last step go live before it has been tried on a phone?** Merging to `master` publishes TempoDojo, and previews have no link to STEM, so a phone can only try the published app. *Recommended: yes, once the link to the NAS works.* Until someone enters a code, the only thing anyone sees is the row "Activation code".
2. **Should the music stop when the phone is locked or another app is opened?** The design doesn't say. *Recommended: yes.* The picture stops then anyway, so both stop and wait for Play.
3. **What happens if STEM doesn't answer when a song is opened?** The design says to open the normal video with a message. The handoff says to retry quietly, because every update takes STEM away for about 20 s. *Recommended: both.* It tries for up to 30 s with a button "Play the normal video", then opens the normal video with the message.

## Decided here

- **Different starts:** if the video has an intro that the split lacks, the song starts where the sound starts. Times on the screen, loops and sections are always times of the video, so they also fit the normal video.
- **First start and later starts:** the picture goes first only at the first Play of a visit, because that is where an advert comes. After that the sound starts at once and the picture follows. A count-in would otherwise end in a gap.
- **`ready` in the song record:** the design lists id and drums. `ready` is added, so finished songs aren't asked about each time the list opens.
- **Always the small files:** the gateway only passes on `.m4a`. The copied engine would ask for full quality in a browser that can't unpack them, so it gets its own check (step 7).
- **`keep.ts` isn't copied.** It stores songs on the device, and offline playing isn't a goal.
- **The library isn't called `stem`:** `.nxignore` contains `stem`, which would hide a folder of that name from Nx.
- **The screen's 10 s limit for starting doesn't apply to split songs.** An advert can take longer. They have "Start without the video" after 3 s instead.
- **A song that becomes ready while it is open** stays the normal video until it is opened again.
- **Already done in stage 3:** the service worker leaves `/api/` alone, and `PRODUCT.md` names STEM as the exception.
- **Left alone:** entering a code again on an active device uses another of the 5 places; the owner can remove the old one. The two small points at the end of the handoff's list concern the NAS.

## For every builder

- Do only your step. Write only the files it lists. Don't delegate, don't use git, don't run tests, don't delete files. If something is missing or contradicts the code, stop and report it.
- Never change an existing test. Add new test files with the names given.
- Write the tests first. Vitest globals (`describe`, `it`, `expect`, `vi`) are available without an import.
- TypeScript is strict: no `any`, no unused names. Single quotes, two spaces, semicolons, as in the files around. A comment only says what the code can't.
- The app is in English only. Use the texts exactly as given, with straight apostrophes (`'`) and `…` as one character.
- Every control is at least 48 px high, and Play 64 px. State never rests on colour alone. No new colours, no animation.
- Never log or store a code. The device pass is a cookie that no script can read, so there is nothing else to store.
- `libs/adapters/stem-player/src/index.ts` belongs to the coordinator, who adds one export line per finished step.

**For the coordinator**
- Branches start from `master` and are named as below. One pull request per step, title like `Copy the audio engine for split songs (STEM stage 4)`.
- **No existing test should break.** The new members are optional or sit in new interfaces, so today's fakes still fit. If an existing test fails, the step is wrong, not the test. The two `YoutubePlayerScreen` tests that fail on a busy PC are the exception: run that file alone.
- One test file: `npx vitest run --config libs/adapters/stem-player/vitest.config.mts api`, or `--config apps/studio-web/vite.config.mts CodeSection`. The PC is short of memory, so one file at a time and never two builds at once.
- No workflow tests TempoDojo; only `stem/` has one. The checks after each group are the only net.

## Order

| Group | Steps, can run together | Waits for | Checks after the group |
|---|---|---|---|
| A | 1 `stem-audio-copy`, 2 `stem-record`, 3 `stem-picture-mute` | nothing | new and existing tests of `stem-player`, `core-songlab`, `storage`, `youtube`, `src/songs`; `npx nx build studio-web`; a Guitar Pro song still plays in the built app |
| B | 4 `stem-api`, 5 `stem-follow`, 6 `stem-dev-bridge` | 1 | tests of `stem-player`; the bridge answers (step 6) |
| C | 7 `stem-sound`, 8 `stem-split-player`, 9 `stem-code-row`, 10 `stem-adding`, 11 `stem-controls` | 2, 3, B | tests of `stem-player`, `src/settings`, `src/stem`, `src/songs`; `npx nx typecheck studio-web` |
| D | 12 `stem-together`, 13 `stem-rows`, 14 `stem-fill-screen` | C | the same |
| E | 15 `stem-open-song` | D | the same, and `npx nx build studio-web` |
| F | 16 `stem-turn-on` | E, question 1 | everything, one project at a time; `npx nx run-many -t lint typecheck`; "On the PC" below |

No two steps of a group touch the same file. In groups C and D, run at most three builders at once.

## Shared interfaces

Step 1 creates these files with exactly this content. Later steps import from them and never change them.

`libs/adapters/stem-player/src/contract.ts`

```ts
import type { VideoPlayer } from '@tempodojo/youtube';

export type StemStatus = 'waiting' | 'downloading' | 'splitting' | 'ready' | 'failed';

/** What STEM says about a song on this person's list. duration, frames and pieces are 0 until it is ready. */
export interface StemSong {
  id: string;
  video: string;
  title: string;
  artist: string;
  status: StemStatus;
  progress: number;
  error: string | null;
  worker: 'ok' | 'away' | 'outdated';
  duration: number;
  frames: number;
  pieces: number;
  /** What is at `t` in the split is at `t + shift` in the video. From -20 to 20 s. */
  shift: number;
}

/**
 * signed-out: this device's pass no longer counts. gone: the song isn't on the list.
 * away: STEM can't be asked now, try again. refused: STEM said no, and `message` says why.
 */
export type StemErrorKind = 'signed-out' | 'gone' | 'away' | 'refused';

export class StemError extends Error {
  constructor(
    public readonly kind: StemErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'StemError';
  }
}

/** Every call rejects with a StemError. */
export interface StemApi {
  activate(code: string, label: string): Promise<{ name: string }>;
  me(): Promise<{ name: string }>;
  deactivate(): Promise<void>;
  /** Also takes a song that is on the list already, and retries one that failed. */
  add(youtubeId: string): Promise<StemSong>;
  song(id: string): Promise<StemSong>;
  remove(id: string): Promise<void>;
  /** Playing started. */
  used(id: string): Promise<void>;
  pieceUrl(id: string, part: string, index: number): string;
}

export type LostReason = 'signed-out' | 'gone' | 'broken';

export interface SplitState {
  /** Play was pressed, and this is what the song waits for. */
  waiting: 'picture' | 'sound' | null;
  /** The wait has taken 3 s for the picture or 10 s for the sound. */
  long: boolean;
  /** The picture can't be shown. The song plays without it. */
  soundOnly: boolean;
  /** The browser refused to start the sound. */
  blocked: boolean;
  /** The split can't be played any more. Final. */
  lost: LostReason | null;
}

/** A split song with its picture. Times are times of the video. `play` must be called inside a tap or key press. */
export interface SplitPlayer extends VideoPlayer {
  /** Repeats this part without a gap in the sound. */
  setLoop(range: { a: number; b: number } | null): void;
  /** After each complete time through the loop. */
  onLoopPass(cb: () => void): () => void;
  setDrums(on: boolean): void;
  playWithoutPicture(): void;
  state(): SplitState;
  onState(cb: (state: SplitState) => void): () => void;
}
```

`apps/studio-web/src/stem/types.ts`

```ts
import type { StemApi } from '@tempodojo/stem-player';

export type StemAccess =
  | { kind: 'loading' }
  | { kind: 'off' }
  | { kind: 'on'; name: string }
  | { kind: 'signed-out' };

export interface Stem {
  access: StemAccess;
  api: StemApi;
  /** Rejects with a StemError. */
  activate(code: string): Promise<void>;
  /** Rejects with a StemError. The device then stays active. */
  turnOff(): Promise<void>;
  /** Call this when any call fails with 'signed-out'. */
  signedOut(): void;
}
```

Step 2 adds to `libs/core/songlab/src/types.ts` and `apps/studio-web/src/songs/types.ts`:

```ts
/** The split of a YouTube song. Only this device's activation can play it. */
export interface SongStem { id: string; drums: boolean; ready: boolean }
// in Song: stem?: SongStem | null;

export interface StemLibrary extends SongLibrary {
  /** The only way to change a song's stem part. `update` keeps what is stored. */
  setStem(songId: string, stem: SongStem | null): Promise<void>;
}
```

---

### Step 1: The audio engine, copied (Codex Astra, medium)

Branch `stem-audio-copy`. Codex, because it is copying byte for byte, configuration and a build. The copied files don't count towards the size limit; its own lines are about 250.

**Create** `libs/adapters/stem-player/`:
- `package.json`, `tsconfig.json`, `tsconfig.lib.json`, `tsconfig.spec.json`, `eslint.config.mjs`, `vitest.config.mts`: as in `libs/adapters/youtube`, with the name `@tempodojo/stem-player`, Nx name `stem-player`, `"sideEffects": false`, and `@tempodojo/youtube` as its dependency and TypeScript reference. `types` in `tsconfig.lib.json` is `["node", "vite/client"]`. ESLint also ignores `**/vendor`.
- `src/audio/`: from `stem/web/src/audio` with `cp`, unchanged: `clicks`, `core`, `engine`, `loader`, `mixer`, `pieces`, `stretcher`, `worklet`, `testing` (`.ts`), all their `.test.ts` files, `check/`, `vendor/` with its `LICENSE`. **Not** `keep.ts` and `keep.test.ts`.
- `src/types.ts`: only `PARTS`, `Part`, `SAMPLE_RATE`, `PIECE_FRAMES`, `Beat`, `Range` and `DELETED`, copied from `stem/web/src/types.ts` with their comments.
- `src/contract.ts` as above; `src/index.ts` with `export * from './contract';`
- `README.md`: "The engine in `src/audio` is a copy of `stem/web/src/audio`; the list below names what differs. `vendor/` is Signalsmith Stretch 1.3.2, MIT, see `src/audio/vendor/LICENSE`."

**Create** `apps/studio-web/src/stem/types.ts` as above, and `apps/studio-web/src/stem/test-utils.ts`:

```ts
export function stemSong(patch?: Partial<StemSong>): StemSong; // ready, id '0123456789abcdef', video 'dQw4w9WgXcQ', 240 s, 48 pieces, shift 0, worker 'ok'
/** Every method is a vi.fn that succeeds; pieceUrl returns `/api/stem/songs/${id}/${part}/${index}`. */
export function fakeStemApi(song?: StemSong): { [K in keyof StemApi]: Mock<StemApi[K]> };
/** access defaults to { kind: 'on', name: 'Max' }. */
export function fakeStem(patch?: Partial<Stem>): Stem;
/** Extends FakeVideoPlayer of ../songs/test-utils. setLoop, setDrums and playWithoutPicture are vi.fn. */
export class FakeSplitPlayer extends FakeVideoPlayer implements SplitPlayer {
  emitState(patch: Partial<SplitState>): void;
  emitLoopPass(): void;
}
```

**Change**
- The copied `engine.ts`: remove the import of `../session`, add `onSignedOut?: () => void` to `EngineOptions`, and pass `options.onSignedOut` to the loader. In `engine.test.ts` replace the mock of `../session` by a `vi.fn()` passed as that option; no test goes away. Both changes are listed in the README.
- Root `tsconfig.json` and `apps/studio-web/tsconfig.app.json`: references. `apps/studio-web/package.json`: the dependency. `package-lock.json`: only through `npm install`.
- `apps/studio-web/vite.config.mts`: `worker: { format: 'es' as const }` instead of the comment about workers. The audio worklet needs it.

**Test first**, `src/audio/speeds.spec.ts`: `PlayerCore` with a real `Stretcher` at 0.25, 1.25, 1.5, 1.75 and 2 gives only finite numbers, some of them above 0.05, and after 4 s has moved by 4 × speed seconds, within 0.1 s. Don't use `runBlocks` from `testing.ts`: its buffer is too small above 100 % and gives NaN. The engine was only used from 50 to 100 % until now. A trial for this plan with a larger buffer kept ticks within 0.1 ms from 75 to 200 % and within 2.5 ms at 25 %.

**Done when:** `diff -r stem/web/src/audio libs/adapters/stem-player/src/audio` shows only `keep*`, `engine.ts`, `engine.test.ts` and the new spec; all copied tests pass; `npx nx build studio-web` passes; a Guitar Pro song plays in `npx nx preview studio-web`.

### Step 2: The song record (Gemini Helium)

Branch `stem-record`.

**Files:** change `libs/core/songlab/src/types.ts`, `apps/studio-web/src/songs/types.ts`, `apps/studio-web/src/songs/useSongs.ts`. Create `libs/adapters/storage/src/song-stem.spec.ts`, `apps/studio-web/src/songs/useSongs.stem.spec.tsx`.

- Add `SongStem`, `Song.stem` and `StemLibrary` as above. `useSongs` returns `StemLibrary`.
- `setStem` reads the newest stored song (`songsRef`, else `repos.songs.get`), writes it with the new part, and does nothing if the song is gone.
- `update(song)` ignores `song.stem` and keeps the stored one. The player screens write whole records from an older copy, and would otherwise undo a `setStem`. Don't add a `stem` key to a song that has none.
- `songsRef.current` is updated in the same moment as the state in `update`, `touch`, `setStem`, `remove` and both ways of adding, so that two calls in a row see each other.
- No new database version and no new `BACKUP_VERSION`: the field isn't indexed, and older app versions keep a field they don't know.

**Tests first**
- Storage: a song stored without `stem` loads unchanged. A version 2 backup made without it restores to equal songs. A song with `stem` survives export and import. A row `{ key: 'stem', value: { name: 'Max' } }` in `kv` isn't in the text of `tempodojo.json`, and is still there after `importBackup`.
- `useSongs`: `setStem` followed at once by `update` with an older copy keeps both changes; so does the other order. `setStem` on a removed song writes nothing. `update` on a song without `stem` writes a record without that key.

**Done when:** both new specs, `songs.spec.ts`, `backup.spec.ts` and `useSongs.spec.tsx` pass.

### Step 3: A picture that stays silent (Gemini Helium)

Branch `stem-picture-mute`.

**Files:** change `libs/adapters/youtube/src/video-player.ts`, `libs/adapters/youtube/src/youtube-player.ts`. Create `libs/adapters/youtube/src/youtube-mute.spec.ts`.

```ts
/** in VideoPlayer. Keeps the video silent. Call it again to undo YouTube's own sound button. */
mute?(): void;
```

- `mute()` sets a flag `silent`. If the player is ready and `!player.isMuted()`, it calls `player.mute()`. `onReady` does the same when the flag is set.
- With the flag set, `endQuiet` and `play` never call `unMute`. `isMuted()` can lag behind, so the flag decides, not the player.

**Tests first**, with a `FakeYT` like the one in `youtube-player.spec.ts`: `mute` before ready mutes when ready; seek, then play on a muted player never unmutes, also while `isMuted()` still says false; after the listener turned the sound on, a second `mute()` silences it; without `mute`, the calls are the same as today.

**Done when:** the new spec and `youtube-player.spec.ts` pass.

### Step 4: The client (Gemini Helium)

Branch `stem-api`.

**Files:** create `libs/adapters/stem-player/src/api.ts`, `api.spec.ts`.

```ts
export function createStemApi(ask?: typeof fetch, limitMs?: number): StemApi; // default 25_000: the gateway itself gives up after 20 s
/** Repeats a call that fails with 'away' after 1, 2, 4 and then every 5 s, until `forMs` is over. Other errors pass at once. */
export function patiently<T>(call: () => Promise<T>, options: { forMs: number; signal?: AbortSignal }): Promise<T>;
export const AWAY = "STEM can't be reached right now.";
```

| Method | Request to `/api/stem/` |
|---|---|
| `activate` | `POST activate` `{code, label}` |
| `me`, `deactivate` | `GET me`, `POST deactivate` |
| `add` | `POST songs` `{link: 'https://www.youtube.com/watch?v=<id>'}` |
| `song`, `remove`, `used` | `GET songs/<id>`, `DELETE songs/<id>`, `POST songs/<id>/used` |
| `pieceUrl` | `/api/stem/songs/<id>/<part>/<0000>.m4a` |

- An answer counts as JSON only if its `Content-Type` starts with `application/json` and it parses to an object. Over Cloudflare's daily limit the app's own page may come back with status 200.
- 204 is success for `deactivate`, `remove` and `used`. For these, any other success is `away`.
- JSON with 401 is `signed-out`; 404 is `gone`; 507 and any other 4xx are `refused`. `message` is the answer's `detail`.
- Everything else is `away` with the message `AWAY`: 5xx, no JSON, no connection, no complete answer within `limitMs`, a success without the expected fields (`name`, or `id` and `status`).
- `remove` treats `gone` as done. Ids go through `encodeURIComponent`. A POST with a body sends `Content-Type: application/json`. Nothing is retried here.
- `patiently` rejects with the last error, and at once with the signal's reason when aborted.

**Tests first**, one each: every row of the table; 401 as JSON is `signed-out`, 401 and 200 as HTML are `away`; 502 is `away`; 403, 409, 422, 429 and 507 are `refused` with their `detail`; a body that never ends is `away` after `limitMs`; `patiently` gets through 20 s of 502 and then succeeds, stops on 401 at once, gives up after `forMs`, and stops when aborted. Use fake timers.

**Done when:** the spec passes.

### Step 5: The picture follows the sound (Gemini Neon)

Branch `stem-follow`.

**Files:** create `libs/adapters/stem-player/src/picture-follower.ts`, `picture-follower.spec.ts`, `sound-engine.ts`, `test-fakes.ts`.

```ts
// sound-engine.ts, only this type
export type SoundEngine = Pick<PlayerEngine, 'playing' | 'buffering' | 'play' | 'pause' | 'seek' | 'position' | 'setSpeed'
  | 'setGains' | 'setLoop' | 'dispose' | 'addEventListener' | 'removeEventListener'> & { readonly context: { resume(): Promise<void> } };
// test-fakes.ts, for this step and steps 7, 8 and 12. Both move with the clock given to them.
export class FakePicture implements VideoPlayer { constructor(now: () => number, seekMs?: number); emitPlaying(on: boolean): void; emitError(): void }
export class FakeEngine extends EventTarget implements SoundEngine { constructor(now: () => number); refuse: boolean; emitBuffering(on: boolean): void; emitWrapped(): void; emitEnded(): void }

// picture-follower.ts
export class PictureFollower {
  constructor(picture: Pick<VideoPlayer, 'time' | 'duration' | 'seek'>, wanted: () => number, rate: () => number, now?: () => number);
  /** Called every 250 ms while both run. */
  look(): void;
  /** Sends the picture to the sound right now: after a jump or a loop's restart. */
  jump(): void;
  /** Both were stopped. Forgets the readings, keeps what was learned. */
  rest(): void;
}
```

- `wanted()` is the time of the video that fits what is heard. A difference is `(picture.time() - wanted()) / rate()`, in seconds of real time.
- `jump` seeks to `wanted() + lead * rate()`. `lead` starts at 0.3 and makes up for the time YouTube needs. Readings within 1000 ms after a jump don't count.
- `look` keeps the last 3 readings and uses their median. The first median after a jump corrects the lead: `lead -= median`, kept between 0 and 1.5.
- A median beyond ±0.12 leads to a jump, at most every 3000 ms. After 3 jumps in a row that didn't help, at most every 12 000 ms, so that a slow connection isn't made worse.
- It does nothing when `wanted()` is within 0.5 s of the picture's end or beyond it.

**Tests first**, with a fake clock and a fake picture that needs a set time to carry out a jump: 60 ms off is left alone; 400 ms off is corrected, and with a picture that needs 700 ms the second correction ends within 100 ms; a single wild reading does nothing; a picture that stands still gets 3 jumps 3 s apart and then one every 12 s; the same holds at rates 0.5 and 2; past the picture's end nothing happens; `rest` drops old readings.

**Done when:** the spec passes.

### Step 6: STEM on the PC, for development (Codex Astra, medium)

Branch `stem-dev-bridge`.

**Files:** create `apps/stem-gateway/dev/bridge.mjs`. Change `apps/studio-web/vite.config.mts` and the section "STEM" of `docs/deploy.md`.

- `bridge.mjs` is a plain Node server on `127.0.0.1:8788`. For each request it builds a `Request` with the URL `http://<Host header><path>`, calls `onRequest` from `functions/api/stem/[[path]].ts` with `env.STEM.fetch = (request) => gateway.fetch(request, env)`, and streams the answer back. `env.NAS.fetch` sends `http://stem/…` to `STEM_DEV_NAS`, by default `http://127.0.0.1:8431`. The keys come from `STEM_DEV_KEY` and `STEM_DEV_PASS_KEY`; without them it stops with a message. It sets `CF-Connecting-IP` to `127.0.0.1`. When the page aborts, the request to the NAS is aborted too.
- Browsers refuse a `__Host-` cookie on plain HTTP in some cases, so the bridge renames it to `dev-stem` without `Secure` on the way out, and back on the way in.
- `STEM_DEV_AWAY=1` answers everything with 502. `STEM_DEV_SLOW=2000` delays every piece by that many ms.
- Vite: `server.proxy` and `preview.proxy` send `/api/stem` to `http://127.0.0.1:8788` without changing the host. When the bridge is off, the page gets an answer that isn't JSON, which is a useful case too.
- `docs/deploy.md`: how to start it, as below. The keys are for a trial folder only, never the real ones.

```sh
# in stem/, with PYTHONPATH=server, after npm --prefix web run build; <data> is a new, empty folder
STEMAPP_DATA=<data> python -m stemapp.nas new-app-key                                # prints both keys
python server/tests/run_nas.py <data> 8430 trial-code trial-worker 8431 <STEM_KEY>   # sign up at http://localhost:8430 with trial-code, then People: make a code
python server/tests/run_worker.py http://localhost:8430 <work> trial-worker          # turns every link into 8 s of a tone, without internet or AI
```

  `stem/start.ps1 -NoWorker -NoBrowser` runs the same service with real songs that were split on the PC before; its folder for `STEMAPP_DATA` is `<Data>/nas`.

**Done when**, on the PC: the service, the stand-in worker, the bridge and `npx nx serve studio-web` run; in the page's console, `fetch('/api/stem/activate', …)` answers a name, a link becomes ready, and a piece arrives as `audio/mp4`; `STEM_DEV_AWAY=1` gives 502; `npx nx build studio-web` still passes.

### Step 7: Opening the sound (Gemini Neon)

Branch `stem-sound`.

**Files:** create `libs/adapters/stem-player/src/open-sound.ts`, `open-sound.spec.ts`, `memory.spec.ts`.

```ts
// SoundEngine is in sound-engine.ts
export function openSound(
  api: Pick<StemApi, 'pieceUrl'>,
  song: StemSong,
  onLost: (why: 'signed-out' | 'gone') => void,
  deps?: { create?: typeof PlayerEngine.create; ask?: typeof fetch; limitMs?: number },
): Promise<SoundEngine>;
/** For PlayerEngine.create: always the small files, or an Error with CANNOT_PLAY. */
export function findSmall(context: BaseAudioContext): Promise<Unpacker>;
```

- `findSmall` uses `smallOffset` and `trimSmall` from `audio/pieces.ts` and `audio/check/check.m4a?inline`. No offset means `CANNOT_PLAY`.
- `create` gets `frames: song.frames`, `near: false`, the piece addresses and a guarded fetch. The guard turns three answers into errors, which the engine's loader then retries quietly: a 200 whose type isn't `audio/mp4`, and a 401 or 404 that isn't JSON.
- The engine's 401 becomes `onLost('signed-out')`, its `error` event `onLost('gone')`, each at most once.
- If `create` takes longer than `limitMs` (15 000), the promise rejects, and an engine that still arrives is disposed.
- The loader already has the limit of our own per piece: 15 s including the body, then it asks again after 0.5, 1, 2 and every 4 s for as long as needed. Don't add another.

**Tests first**
- `open-sound.spec.ts`: a browser with only full quality is refused; HTML with 200, 401 and 404 leads to another try and not to `onLost`; JSON with 401 and 404 leads to one `onLost` each; **a piece whose body stops halfway is asked for again after 15 s and then plays**; 502 for 20 s is followed by all wanted pieces, without any event; a late engine is disposed.
- `memory.spec.ts`, with the `PieceLoader` and tiny decoded pieces: playing a song of 60 × 6 = 360 pieces from start to end asks for each exactly once, at most 12 at a time, and never holds more than 8 × 6. With the real size that is at most 42 MB. After `dispose` in the middle of loading, every open request is aborted and none follows.

**Done when:** both specs and the copied tests pass.

### Step 8: The split player, starting and stopping (Gemini Neon)

Branch `stem-split-player`.

**Files:** create `libs/adapters/stem-player/src/split-player.ts`, `split-player.spec.ts`. The fakes are in `test-fakes.ts`, the type `SoundEngine` in `sound-engine.ts`.

```ts
export interface SplitPlayerDeps {
  openSound(onLost: (why: 'signed-out' | 'gone') => void): Promise<SoundEngine>;
  openPicture(): VideoPlayer;
  /** Playing started; at most once in 30 minutes. */
  used(): void;
  now?: () => number;
}
export function createSplitPlayer(song: StemSong, drums: boolean, deps: SplitPlayerDeps): SplitPlayer;
```

1. **Times.** Video time = sound time + `shift`. The song runs from `max(0, shift)` to `duration + shift`; `seek` keeps to that. `duration()` is the end. `time()` is what is heard, or where the song will start while it waits.
2. **Ready** when the engine is there and the picture is ready or has failed, or 5 s after the engine. A failing engine sets `lost: 'broken'` and rejects with `VideoError('unavailable')`.
3. **Play** first calls `engine.context.resume()`, before any `await`, because browsers only allow sound inside a tap. No sound is started anywhere else without an earlier `play`.
4. **First start of a visit:** `picture.mute?.()`, `picture.play()`, `waiting: 'picture'`. Look every 100 ms. When its time has risen in two looks and is within 3 s of the start, the engine seeks to that moment and plays. After 3 s, `long: true`. An advert just makes this wait longer.
5. **Later starts:** engine and picture start together.
6. `playWithoutPicture` starts the engine at once. The picture may still join.
7. **The picture fails** (`ready` rejects, or `onError`): `soundOnly: true`. A song that waits for it starts right away.
8. **The browser refuses the sound:** `engine.playing` is still false 800 ms after `engine.play()`. Pause the picture, set `blocked: true`, report `onPlaying(false)`. The next `play` clears it.
9. **Pause** stops both, also during a wait. If the engine stops by itself, as in a phone call, the picture stops and `onPlaying(false)` is reported.
10. **The end:** report `onEnded`, then `onPlaying(false)`. The picture stops at the beginning. A picture that ends before the sound changes nothing.
11. `onPlaying(true)` is reported when sound is heard, not when Play is pressed. The practice log and `used()` depend on it.
12. `setRate(rate)` is `engine.setSpeed(rate * 100)` and the picture's rate. `rates()` are the picture's, or 0.25 to 2 in steps of 0.25 without one. `setDrums` sets the gain of drums to 1 or 0, the others stay 1.
13. `onLost` pauses both, sets `lost` and reports `onPlaying(false)`.
14. **Destroy** works at any moment and twice: timers, listeners, picture and engine end. An engine that arrives later is disposed at once. No callback comes after it.

`setLoop` and `onLoopPass` do nothing in this step.

**Tests first**, one per rule, with fake timers. Also: with `shift` 5, playing from 0 starts at 5; with `shift` −5, video time 0 is second 5 of the sound; an advert of 40 s, then the picture moves: the sound starts there; `resume` was called before the first `await` in `play`; destroyed while the engine is still opening.

**Done when:** the spec passes. File and spec together have about 300 lines; use `it.each` where only the values differ.

### Step 9: The activation code (Gemini Helium)

Branch `stem-code-row`.

**Files:** create in `apps/studio-web/src/`: `stem/useStem.ts`, `stem/useStem.spec.tsx`, `stem/device-label.ts`, `settings/CodeSection.tsx`, `settings/CodeSection.spec.tsx`, `settings/code.css`.

```ts
export function useStem(kv: KvRepository, api: StemApi | null): Stem | null; // null without an api
export function deviceLabel(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>, installed: boolean): string;
export function CodeSection(props: { stem: Stem; confirm?: (message: string) => boolean }): JSX.Element;
/** Also opened from the player. onDone is called after a successful activation. */
export function CodeSheet(props: { open: boolean; stem: Stem; onClose: () => void; onDone?: () => void }): JSX.Element;
```

- `useStem` keeps `{ name }`, `{ signedOut: true }` or `null` under the key `stem` in `kv`. Without a stored name it **never sends a request**. With one it is `on` at once and calls `me()` once in the background: `signed-out` becomes `{ kind: 'signed-out' }`, anything else changes nothing.
- `turnOff` calls `deactivate` and then stores `null`. If the call fails, the device stays active, because its cookie is still there.
- `deviceLabel`: `iPhone`, `iPad` (also a `Macintosh` with more than one touch point), `Android`, `Windows`, `Mac`, else `Browser`; followed by ` app` when installed (`display-mode: standalone`).
- The row and the sheet look like `BackupSection` and `AddYoutubeSheet`: `h3.field-label`, `.backup-note`, `.text-button`, `.songs-sheet-primary`. `code.css` only sets `.code-section { display: grid; gap: 12px; }` and `.code-actions { display: flex; flex-wrap: wrap; gap: 8px; }`.
- The input has `autoCapitalize="characters"`, `autoComplete="off"`, `spellCheck={false}`. An error is a `role="alert"` tied to the input, and focus goes back to it. The button is disabled while the call runs.

| Where | Text |
|---|---|
| Heading of the row, title of the sheet | Activation code |
| Row when off | button "Enter a code" |
| Row when on | "Active for Max." with the buttons "Enter a code" and "Turn off on this device" |
| Row when signed out | "This device is no longer active." with "Enter a code" |
| Sheet | field "Code", button "Activate", closing label "Cancel" |
| Note in the sheet | The person who gave you this code can see which songs you split and how often you play them. |
| Nothing typed | Type the code you were given. |
| Before turning off | Turn this off on this device? You need the code to turn it on again. |
| `refused` | the message from STEM |
| anything else | STEM can't be reached right now. Try again in a minute. |

The row says nothing about STEM. "Enter a code" also stays while active, because a wrong key or a new database on the NAS shows itself only as "can't be reached".

**Tests first:** each text in its state; no request without a stored name; 401 from `me` turns to "no longer active" and is still so after a reload, 502 doesn't; a wrong code shows STEM's message and keeps the typed text; a code is never written to `kv`; turning off asks first, and a failed call leaves it active with the message; six user agents for `deviceLabel`.

**Done when:** both specs pass.

### Step 10: Asking for a split and watching it (Gemini Neon)

Branch `stem-adding`.

**Files:** create `apps/studio-web/src/stem/useSplits.ts`, `useSplits.spec.tsx`.

```ts
export type SplitView =
  | { kind: 'none' } // not a YouTube song, or no active code
  | { kind: 'offer'; error: string | null } // has no split
  | { kind: 'checking' }
  | { kind: 'waiting'; forPc: boolean }
  | { kind: 'downloading' }
  | { kind: 'splitting'; percent: number }
  | { kind: 'failed'; error: string }
  | { kind: 'away' }
  | { kind: 'ready' };
export interface Splits {
  view(song: Song): SplitView;
  /** Asks for the split. Also "Try again". Never rejects. */
  ask(song: Song): Promise<void>;
  /** After a song was removed: takes it off the person's list. Never rejects. */
  forget(song: Song): Promise<void>;
}
/** `watching` is true while the list is on screen. */
export function useSplits(library: StemLibrary, stem: Stem | null, watching: boolean, pollMs?: number): Splits; // 5000
```

- `ask` shows `checking`, calls `patiently(() => api.add(song.youtubeId), { forMs: 30_000 })` and stores `setStem(song.id, { id, drums: song.stem?.drums ?? false, ready: status === 'ready' })`. On failure the song keeps what it had, and the view is `offer` with the message, or `failed` if it had a split.
- A second `ask` for the same song while one runs does nothing.
- Songs with `stem.ready` are `ready` without a request. Others with a `stem` are asked about every `pollMs`, one after the other, only while `watching`, the page is visible and access is `on`. `failed` isn't asked about again.
- `ready` from STEM is stored. `gone` adds the link again by itself, as with a restored backup or a second device. `signed-out` calls `stem.signedOut()`.
- `away` keeps the last known view and tries again after 5, 10, 20 and then every 30 s. Only after 60 s without an answer does the view become `away`. So an update on the NAS isn't seen.
- `worker` other than `ok` means `forPc: true`.
- `forget` calls `api.remove` only if access is `on` and no other song in the library has the same `stem.id`. Errors are ignored; the entry then just stays on the list.
- After unmounting, nothing is written or asked.

**Tests first:** each state from its answer; a new song that is ready at once; an old song without `stem` is `offer`, and nothing is sent; 502 for 20 s shows no change; after 60 s `away`, and back to normal by itself; `gone` leads to one new `add` and keeps `drums`; 429 shows its message; two songs of one video, one removed: no `remove`; no request while the page is hidden, while not `watching`, or with access `off`.

**Done when:** the spec passes.

### Step 11: The YouTube screen with a split (Gemini Neon)

Branch `stem-controls`.

**Files:** change `apps/studio-web/src/songs/YoutubePlayerScreen.tsx`, `SongBar.tsx`, `song-player.css`. Create `YoutubePlayerScreen.split.spec.tsx`.

```ts
// new, optional props of YoutubePlayerScreen
split?: {
  open(el: HTMLElement): SplitPlayer;
  drums: boolean;
  onDrums(on: boolean): void;
  onNormal(): void;
  onLost(why: LostReason): void;
  onEnterCode(): void;
};
/** Shown above the controls. */
note?: ReactNode;
// new, optional props of SongBar
drums?: boolean;
onDrums?: (on: boolean) => void;
```

Without `split` and `note` the screen behaves and renders exactly as before.

1. The effect that loads the video uses `split.open(el)` instead of `players.video(…)`. Hold `split` in a ref like `players`, so that a new object doesn't reload the player.
2. The player repeats the loop itself: `setLoop({ a, b })` while Loop is on and both ends are set, else `null`. With Count-in on and a BPM it stays `null`, and today's way through `backToA` is used, because the count belongs between two passes. Set it again after a reload of the player.
3. `onLoopPass` calls `loopStateRef.current.onPass()`. While the player owns the loop, the check every `pollMs` only does one thing: when the time is at or past B, it calls `backToA.current(false)`, with the same `SEEK_WAIT_MS`.
4. No `START_TIMEOUT_MS` timer. The state below replaces it.
5. `state.lost` calls `split.onLost(why)` once.
6. While loading, the head says "Getting the song without drums…" instead of "Loading video…".
7. **Drums:** a `.check` in the dock row with the text "Drums", after the options button, class `check song-dock-drums`. It shows the choice at once, and calls `player.setDrums` and `split.onDrums`.
8. The notice area of `SongBar` gets, in this order: `note`, then the first line below that applies, then what is there today. Each is `<div className="stem-note" role="status"><p>…</p><div>buttons</div></div>`.

| State | Text | Buttons (`.text-button`) |
|---|---|---|
| `blocked` | Your browser held back the sound. Press Play again. | |
| `waiting: 'picture'` | Waiting for the video… | when `long`: "Start without the video" → `playWithoutPicture()` |
| `waiting: 'sound'` | Loading the sound… | |
| the same, `long` | The sound isn't coming through. The song goes on by itself when it does. | "Play the normal video" → `onNormal`; "Enter a code" → `onEnterCode` |
| `soundOnly` | This video can't play here, so you only hear the song. | |

```css
.song-dock-drums { flex: 1 1 100%; }
.song-dock-drums span { width: 100%; justify-content: center; }
.stem-note { display: grid; gap: 8px; color: var(--fg); font: 600 0.875rem/1.45 var(--font); }
.stem-note p { margin: 0; }
.stem-note div { display: flex; flex-wrap: wrap; gap: 8px; }
.stem-note div:empty { display: none; }
@media (min-width: 640px) { .song-dock-drums { flex: none; } }
```

**Tests first**, with `FakeSplitPlayer`: each row of the table; Drums is off at first, toggles, and reports; Loop hands A and B to the player, moving B hands over the new end, switching off hands over `null`; a pass from the player raises "Pass" and steps the trainer's speed; with Count-in and a BPM the player gets `null`, and the count runs before the next pass; no "The video didn't start" after 10 s; `lost` is reported once; leaving during `waiting` destroys the player; without `split` there is no Drums switch, and `players.video` is called.

**Done when:** the new spec, `YoutubePlayerScreen.spec.tsx` and `GpPlayerScreen.spec.tsx` pass, the last two unchanged. The coordinator looks at it 390 × 844, 844 × 390 and 1180 × 820 px large.

### Step 12: Staying together (Gemini Neon)

Branch `stem-together`.

**Files:** change `libs/adapters/stem-player/src/split-player.ts`. Create `split-together.spec.ts`.

1. While both play, `follower.look()` and `picture.mute?.()` run every 250 ms. After a pause, `follower.rest()`.
2. **Jump:** the sound jumps at once. While playing the picture follows with `follower.jump()`, otherwise with `picture.seek(t)`. During a drag, jumps come every 120 ms and each would load 12 pieces. So when a jump comes less than 250 ms after another, the sound waits until none has come for 250 ms. `time()` already shows the new place, and the picture follows each one.
3. **Loop:** `engine.setLoop` in sound time, from `max(0, a - shift)`. On `wrapped`, `follower.jump()`. `onLoopPass` is reported only for a complete time through: remember where the present stretch began (the last jump, the start, the moment the loop was set, or A after a restart), and count if that is at most 1 s after A. Changing A or B starts a new stretch.
4. **Speed:** `follower.rest()`, so readings at the old speed don't count.
5. **The sound runs out** (`engine.buffering`): the picture pauses, `waiting: 'sound'`, `long` after 10 s. `onPlaying` stays true. When sound comes back, the picture goes on, without a tap.
6. **Locked screen or another app:** when `document.visibilityState` becomes `hidden`, pause both. Nothing starts by itself afterwards.
7. **YouTube's own controls:** if the picture stops without us asking, isn't at its end, the last `follower.jump()` was more than 1 s ago, and it still stands 500 ms later, pause the sound. If it starts without us asking, that is a Play from its place. If it was moved, the sound decides and pulls it back.
8. A phone call that ends doesn't start anything either. One tap on Play goes on from the same place.

**Tests first**, one per rule, with fake timers and the fakes of `test-fakes.ts`. Also: pause, seek while paused, then play: both start at the new place; 30 jumps in 3 s make the engine seek at most twice; a loop of 4 s played 10 times gives 10 passes, one entered in its middle gives none for the first; loop, speed change and seek together keep the difference under 0.12 s with a picture that needs 500 ms per jump; 20 s without sound, then on; hidden during `waiting` ends the wait.

**Done when:** the new spec and `split-player.spec.ts` pass.

### Step 13: The song list (Gemini Helium)

Branch `stem-rows`.

**Files:** change `apps/studio-web/src/songs/SongsScreen.tsx`, `songs.css`. Create `SongsScreen.stem.spec.tsx`.

- New optional prop `splits?: Splits`. Without it the screen renders as today.
- After `library.addYoutube(input)`, the sheet closes, and `splits.ask(song)` runs in the background if `splits.view(song).kind !== 'none'`.
- After `library.remove(song.id)`, call `splits.forget(song)`.
- Under a song's title and meta, inside the `li` and after the Remove button, comes `<div className="song-split">` with `<p role="status">` and at most one button. The song can be opened in every state.

| View | Text | Button |
|---|---|---|
| `none` | no `div` | |
| `offer` | the error, if there is one | Take out the drums |
| `checking` | Checking… | |
| `waiting` | Waiting, or with `forPc`: Waiting for the PC | |
| `downloading` | Downloading | |
| `splitting` | Splitting 42 % | |
| `failed` | Failed: This video is private. | Try again |
| `away` | STEM can't be reached right now. Trying again. | |
| `ready` | no `div`; the meta line reads "YouTube · Without drums · Last 100 %" | |

The button's `aria-label` is "Take out the drums of Rosanna" or "Try again to take out the drums of Rosanna".

```css
.song-list li:has(.song-split) { flex-wrap: wrap; }
.song-split { flex: 1 1 100%; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.song-split p { margin: 0; color: var(--fg-soft); font: 400 0.875rem/1.4 var(--font); font-variant-numeric: tabular-nums; }
.song-split p:empty { display: none; }
```

**Tests first:** each row of the table with a fake `Splits`; a link added with an active code calls `ask` with the new song and closes the sheet before that has finished; a new song can be opened while it waits; removing calls `forget` after confirming and not when declined.

**Done when:** the new spec passes, and `SongsScreen.spec.tsx` unchanged.

### Step 14: Fill screen (Gemini Helium)

Branch `stem-fill-screen`.

**Files:** change `apps/studio-web/src/songs/YoutubePlayerScreen.tsx`, `SongBar.tsx`, `song-player.css`. Create `YoutubePlayerScreen.fill.spec.tsx`.

- Only with `split`. The head gets a button before the BPM: class `song-fill`, `aria-label="Fill screen"`, an SVG of four corners: `<path d="M3 7V3H7M13 3H17V7M17 13V17H13M7 17H3V13" />` in a `0 0 20 20` box.
- It sets `data-fill="true"` on `main`. `SongBar` gets the optional prop `onExitFill`, and shows a button "Exit" with `aria-label="Exit fill screen"` and class `song-dock-button song-dock-exit` while it is given. Escape does the same when no sheet is open.
- Only CSS changes the layout. The video element must stay the same, or the song would load again. The dock with Play, Loop, Drums and Exit stands under the video upright and beside it sideways, never over it.

```css
.song-fill { flex: none; width: 48px; height: 48px; display: grid; place-items: center; border: 1.5px solid var(--lime-edge); border-radius: var(--radius); background: var(--lime-fill); color: var(--lime); cursor: pointer; }
.song-fill svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; }
.shell:has(.song-screen[data-fill='true']) { grid-template-rows: minmax(0, 1fr); padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left); }
.shell:has(.song-screen[data-fill='true']) > :is(.mode-bar, .status-slot) { display: none; }
.hud-screen.song-screen[data-fill='true'] { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; grid-template-areas: 'stage' 'dock'; }
.song-screen[data-fill='true'] :is(.song-head, .deck, .yt-readout, .song-dock-button:not(.song-dock-exit)) { display: none; }
.song-screen[data-fill='true'] .stage { border-top: 0; }
.song-screen[data-fill='true'] .yt-video-box { width: min(100cqw, 100cqh * 16 / 9); }
.song-screen[data-fill='true'] .song-dock-drums { flex: 1 1 auto; }
@media (orientation: landscape) {
  .hud-screen.song-screen[data-fill='true'] { grid-template-columns: minmax(0, 1fr) minmax(120px, auto); grid-template-rows: minmax(0, 1fr); grid-template-areas: 'stage dock'; }
  .song-screen[data-fill='true'] .song-dock { max-width: 200px; align-content: center; border: 0; }
  .song-screen[data-fill='true'] .song-dock-row { flex-flow: column; }
  .song-screen[data-fill='true'] .song-dock-row > * { flex: none; width: 100%; }
}
```

**Tests first:** the button exists only with `split`; it sets `data-fill`, and Exit and Escape take it away; the video slot is the same DOM node before and after, and the player isn't opened twice; Escape in an open sheet only closes the sheet.

**Done when:** the new spec and both older ones pass. The coordinator looks at it 390 × 844, 844 × 390 and 1180 × 820 px large.

### Step 15: Opening a song (Gemini Neon)

Branch `stem-open-song`.

**Files:** create `libs/adapters/stem-player/src/open-split.ts`, `apps/studio-web/src/stem/StemSongScreen.tsx`, `StemSongScreen.spec.tsx`. Change `apps/studio-web/src/songs/types.ts`, `default-players.ts`.

```ts
// open-split.ts: createSplitPlayer with openSound, createYouTubePlayer(el, song.video), and
// used: () => void patiently(() => api.used(song.id), { forMs: 30_000 }).catch(() => undefined)
export function openSplit(el: HTMLElement, song: StemSong, drums: boolean, api: StemApi): SplitPlayer;
// in PlayerFactories, optional because of today's fakes; defaultPlayers sets it to openSplit
split?(el: HTMLElement, song: StemSong, drums: boolean, api: StemApi): SplitPlayer;

export type StemSongScreenProps = Omit<YoutubePlayerScreenProps, 'library' | 'split' | 'note'> & { library: StemLibrary; stem: Stem };
export function StemSongScreen(props: StemSongScreenProps): JSX.Element;
```

It decides once, when the song is opened, and renders `YoutubePlayerScreen` with a `key` that changes with the mode. Each time it hands over the newest record from `library.songs`.

1. Access isn't `on`, or the song has no `stem`: the normal video, no message, **no request**.
2. Otherwise it asks `patiently(() => api.song(id), { forMs: 30_000 })`. Meanwhile, instead of the player: Back, the title, "Getting the song without drums…" (`role="status"`) and "Play the normal video".
3. `ready` with `frames > 0`: the split, and `setStem` with `ready: true` if that is new.
4. `gone`: `api.add(youtubeId)` once, store the new id with the same `drums`, and go on with that answer. A second `gone` counts as `away`.
5. `signed-out`, now or from the player: `stem.signedOut()`.
6. From the player: `onNormal` opens the normal video without a message. `onLost('gone')` starts again at 4, at most once in a visit. `onDrums` stores the choice with `setStem`.
7. "Try again" starts again at 2. "Enter a code" opens `CodeSheet`; after activating, it starts again at 2.
8. Leaving aborts what is running. Nothing is stored or shown afterwards.

| Case | Note above the controls of the normal video | Buttons |
|---|---|---|
| `waiting`, `downloading`, `splitting` | The drums are still being taken out. This is the normal video. | |
| `failed` | Taking out the drums failed. This is the normal video. | |
| `away` | STEM can't be reached right now. This is the normal video, with drums. | Try again, Enter a code |
| `signed-out` | This device is no longer active. This is the normal video, with drums. | Enter a code |
| `refused` | the message from STEM, then " This is the normal video." | Try again |
| `broken` | This device can't play the song without drums. This is the normal video. | |

It uses the class `stem-note`.

**Tests first**, with `fakeStemApi` and `FakeSplitPlayer`: every numbered rule and every row; 502 for 20 s, then ready: the split opens without a message; "Play the normal video" during the wait; a 401 in the middle of a song; a restored backup whose id STEM doesn't know gets a new one, with loop and sections kept; `drums: true` is passed on at the next opening; leaving during the request and during the player's loading: `destroy` is called, `update` and `setStem` aren't.

**Done when:** the spec passes, and so does `npx nx build studio-web`. In the built app the first page load doesn't fetch the player's code (coordinator, network list).

### Step 16: Turning it on (Gemini Helium; the guides by the coordinator)

Branch `stem-turn-on`. The only step after which anyone sees anything.

**Files:** change `apps/studio-web/src/app/app.tsx`. Create `apps/studio-web/src/app/App.stem.spec.tsx`. Coordinator: `apps/studio-web/DESIGN.md`, `docs/deploy.md`.

- `AppDeps` gets `stemApi?: StemApi`. `getDefaultDeps` sets `createStemApi()`. Without it nothing of STEM is there, so `App.spec.tsx` runs unchanged.
- `const stem = useStem(resolved.kv, resolved.stemApi ?? null)` and `const splits = useSplits(library, stem, tab === 'songs' && !openSong)`.
- `settingsExtra`: `{stem && <CodeSection stem={stem} />}` between `BackupSection` and `StorageLine`.
- `SongsScreen` gets `splits={stem ? splits : undefined}`. A YouTube song opens in `StemSongScreen` if `stem` is there, else in `YoutubePlayerScreen`, with the same props and `key`.
- `DESIGN.md`: under **Song**, the Drums switch and Fill screen of a split song, and that the dock may have a second row upright. Under **Loop track**, "YouTube gives no audio" stays true: a split song keeps the plain ruler too.

**Tests first:** without a stored code, opening the app, the list and a YouTube song sends no request at all, and the song is opened by `players.video`; with one, the same song with a `stem` opens the split; the settings show "Activation code"; a song added with a code shows its state in the list and opens as a normal video meanwhile; after a backup is restored the device is still active; with every call failing, metronome, ladder and a Guitar Pro song still open.

**Done when:** every test of the projects touched passes, lint and typecheck pass, and "On the PC" is done.

---

## Learned on the way: where each point is covered

| Point | Steps and tests |
|---|---|
| 401 is signed out, 502 may be anything | 4, 9, 15 |
| Always offer a code, also on a 502 | 9 (row while active), 11 (sound isn't coming), 15 (`away`) |
| A limit of the player's own per piece | 1 (copied), 7: "a piece whose body stops halfway" |
| An answer that isn't JSON | 4 (calls), 7 (pieces), 6 (bridge off) |
| Quiet retries for about 20 s | 7 (pieces), 10 (list), 15 (opening) |
| Previews have no link to STEM | 6 for development; 9: a code can't be entered there, and the message says why |
| Old songs and backups, device pass not in a backup | 2, 15 |
| Existing YouTube songs unchanged without STEM | 11, 16, and `YoutubePlayerScreen.spec.tsx` untouched |
| Little memory, 360 pieces | 7 `memory.spec.ts` |
| Together after pause, jump, speed, loop, lock, lost connection | 5, 12 |
| Sound only after a tap | 8, rules 3 and 8 |
| Leaving while pieces load | 7, 8, 11, 15 |

## On the PC, without the live service

- Every step is tested with fakes and a fake clock. No test needs the internet, the NAS or a key.
- After group E the coordinator tries the whole flow in Chrome with the bridge of step 6 and the stand-in worker: activate, add, watch the states, play, turn off. The first time needs one real split from `stem/start.ps1`, to hear that the drums are gone.
- Then, with a real YouTube picture: the difference between picture and sound at 50, 100 and 150 % (target: typically under 100 ms), a loop of 4 s, `STEM_DEV_AWAY=1` in the middle of a song for 20 s and for 60 s, the bridge switched off, `STEM_DEV_SLOW=2000`, and a video that may not be embedded.
- Without STEM: the bridge off and no code. All other screens behave as before.

## On a phone, with the owner

**Must be live first.** The handoff lists these as open; ask the owner where they stand:
1. The NAS runs a version with the part for TempoDojo, and its tunnel is healthy.
2. `stem-gateway` is in place with both keys, and the Pages project has the binding `STEM` for Production. `https://<TempoDojo>/api/stem/me` answers "This device is no longer active."
3. The splitting program runs on the PC.
4. Step 16 is on `master`, and Cloudflare has published it.
5. The owner made a code for themselves in the admin site.

**Only a real phone can show** (iPhone, iPad and Android, away from the home network, at the kit):
- Entering the code in the installed app, and that it is still active the next day.
- That the sound starts after one tap, also with the ringer switched off, and that iOS doesn't stop the picture when the sound begins.
- That an advert only delays the start. The browser may report the advert's own time; if the sound starts during an advert, step 8, rule 4 needs another sign.
- How well picture and sound fit, also with Bluetooth headphones, which add a delay that not every browser reports.
- Locking the phone, a phone call, another app, and going on afterwards.
- A five-minute song to the end on the weakest phone: no crash, no gaps, screen awake.
- Fill screen, upright and sideways, and whether Play and Drums can be hit from the stool.
- Losing the connection for half a minute, and an update of the NAS during a song.

## Review focus

1. A song is asked for, opened and changed at the same time: neither the split nor the loop is lost. (2, 10, 15)
2. An engine that arrives after the screen was left plays nothing and holds no memory. (7, 8)
3. The picture is paused by YouTube, by the person, or by us: only the person's pause stops the sound. (12)
4. Without a code, not one request goes to `/api/stem/`. (9, 10, 15, 16)
