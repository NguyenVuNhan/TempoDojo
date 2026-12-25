# Stem practice player: design

Date: 2026-12-23. Status: approved by the owner on 2026-12-23.

Each decision is tagged with who made it:
- **[Owner]** the owner said it, or saw it described and agreed.
- **[Call]** the designer's choice. The owner can overrule it.

## Why

The owner plays drums and piano along with real songs for fun. They used Moises on "Welcome to the Black Parade": muted the drums and piano, played those parts over the rest of the band, and looped and slowed the hard passages until they got them right. Moises worked well, but it is a paid product. They want the same practice experience running on their own machine.

It succeeds if the owner opens this for their next song instead of Moises.

## Goals [Owner]

1. Split a song into separate parts.
2. Mute the parts being played and keep the rest of the band.
3. Play a metronome click that follows the song's real beat, including tempo changes mid-song.
4. Select a range, loop it, and slow it down without changing pitch.
5. Work on PC and phone, with a clean, minimal interface in the spirit of Moises.
6. Run on the owner's PC, with no subscription.

## Not in the first version [Owner]

- Accounts, sharing, payments, or more than one user.
- Chords, lyrics, key changes, and other Moises features.
- Downloading from YouTube or any other site. The app takes files the owner already has. (Changed on 24 December 2026: YouTube links can be added too.)
- Recording the owner's playing, or scoring it.

## What would make it a failure

- The click drifts from the music, or is wrong with no quick way to fix it.
- Parts drift apart from each other, or from the click, at any speed.
- A loop stumbles or leaves a gap when it repeats.
- Controls are too small or fiddly to use between takes at an instrument.

## What the test showed

A throwaway test on the test song (314.7 s) ran on the owner's PC: an older NVIDIA card with 8 GB, on Windows 10.

| Step | Result |
|---|---|
| Split with `BS-Roformer-SW.ckpt` | 116 s on the graphics card, 1.55 GB peak graphics memory allocated by PyTorch |
| Split with `htdemucs_6s.yaml` | 58 s, but almost no piano after 1:00 |
| Beats with Beat This, `final0` | 37 s on the processor |

- The owner listened and judged Roformer "close enough to Moises". **Use BS-Roformer-SW. [Owner]**
- It gives six parts: vocals, drums, bass, guitar, piano, other.
- Detected tempo matched published figures: 75/150 BPM, 194, 87.5, then 194 again.
- Mistakes were of two kinds. The click switched between normal and double counting (at 3:58, about 5 s before the song itself speeds up), and it had messy patches (1:35, 1:43–1:46, 4:49–4:55).

Versions that worked together: Python 3.12, `torch` and `torchaudio` 2.7.1 from the CUDA 12.6 package index, `audio-separator`, `beat-this` from its GitHub main branch. `audio-separator` also needed `audioread` installed by hand. The NVIDIA card is an old generation that newer PyTorch builds drop, so pin these versions.

The test lives in `E:\stem-ai-spike`. It is reference material, not a starting codebase.

## Screens

The approved mockup is `.superpowers/brainstorm/7055-1798043719/content/player-v3.html` (kept out of git). It is the reference for layout, colour and behaviour. It is silent and uses fixed data. Where it differs from this document, follow the document. **[Owner]** for its content, unless marked below.

### Library

- A list of songs with title, artist, length, and state: waiting, splitting with progress, ready, or failed.
- **Add song** button on both devices. On the PC, files can also be dropped in.
- Title and artist come from the file's tags, falling back to the file name, and can be edited. **[Call]**
- Deleting asks for confirmation, then removes the song and its parts. The owner's original file is never touched.
- A failed song shows a plain reason and a **Try again** button. **[Call]**

### Player on PC

- One row per part: name, mute, solo, volume, waveform. A click row shows each beat, with its own volume. **[Call]** for click volume.
- Drag across the waveform to choose a loop, which snaps to beats. Click to jump. Zoom in, out, or to the whole song.
- Controls: loop on/off, click on/off, back 5 s, play/pause, time, speed.
- Space plays and pauses.

### Player on phone

- One waveform of the parts currently heard. Pinch or use buttons to zoom; **Zoom to loop** and **Whole song** shortcuts; a strip underneath shows position and can be dragged.
- Per part: volume and mute. No solo. **[Call]**
- The same playback controls, with touch targets at least 44 px high.
- Click fixing is on the PC only.
- The screen stays awake while a song plays. **[Call]**

### Look

Dark, near-black background, grey waveforms, one green accent, orange for muted. 
- Obvious actions use icons: play/pause, back 5 s, loop, click, mute, solo, zoom, add, undo, back to library, delete. **[Owner]** for icons; **[Call]** for which actions count as obvious.
- Actions an icon would leave unclear keep words: Half, Double, Earlier, Later, Tap along, Reset, Zoom to loop, Whole song. **[Call]**
- Every icon has a tooltip on PC and a label for screen readers.

## Behaviour

### Playing

- Speed runs from 50% to 100% in 5% steps. Pitch stays the same.
- All parts and the click share one clock.
- Mute, solo, volume and speed changes take effect during playback without stopping it.
- If any part is soloed, only soloed parts are heard. The click is not affected by solo. **[Call]**
- A loop repeats without an audible gap and continues until turned off.
- Clicking the waveform outside the loop turns the loop off. **Back 5 s** inside a loop stops at the loop's start and leaves it on. **[Call]**
- Muted parts keep their volume setting.

### Beat and click

- The song is stored as a list of beat times, never as one tempo. The click plays on each beat, with a higher sound on the first beat of a bar where that is known.
- Slowing down stretches the click with the music.
- Fixes apply to the selected range: **[Owner]** for the set, **[Call]** for the details
  - **Half** keeps every other beat, starting with the first bar start in the range, or the first beat if there is none.
  - **Double** adds a beat midway between each beat in the range and the one after it.
  - **Earlier / Later** move the beats by 20 ms per press. The selected range moves with them, so repeated presses move the same beats.
  - **Tap along** plays the range while the owner taps a key or button on each beat. The taps replace the beats in that range. At slowed speed, taps are converted back to song time.
  - **Undo** steps back one fix; **Reset** restores the detected beats for the whole song.
- Bar starts survive a fix where their beat survives. Tapped ranges have no bar starts, so every click there sounds the same. Correcting bar starts by hand is not in the first version. **[Call]**
- Detected beats are kept unchanged alongside the fixed version, so Reset always works.

### Adding a song

1. The file is uploaded and copied into the library. Accept common audio types: MP3, WAV, FLAC, M4A, OGG.
2. It waits its turn. Only one song is processed at a time.
3. It is split, its beats are found, and its waveforms are prepared. A five-minute song should take about three minutes on this PC, an estimate from the test.
4. It becomes ready. Other songs stay playable during this.

If the app or PC stops midway, unfinished songs go back in the queue on the next start. **[Call]** Unreadable files are rejected with a clear message.

### Remembering

Each song keeps its volumes, mutes, speed, last loop, click setting and click fixes. They are stored on the PC and shared by both devices. Solo is temporary: it is not saved or shared, so a phone never opens a song with parts silenced by a solo set on the PC. **[Call]** If both change the same song, the latest change wins. **[Call]** The two devices do not mirror each other live. **[Call]**

## How it runs

- The owner starts it on the PC and opens it in a browser. The PC must be on for the phone to work. **[Owner]**
- One start command. No automatic start with Windows. **[Call]**
- Python does splitting and beat detection and serves the app; the player is a web page. **[Owner]** agreed; specific libraries are the builder's.
- Everything the app stores goes in one configurable folder, by default `E:\stem-ai-library`. **[Call]** for the name.
- The AI models are downloaded once at setup. After that, processing and PC playback need no internet.

### Reaching it from the phone [Owner]

- The phone is an Android device using Chrome. Other phones and browsers are not a target for the first version.
- The phone connects through Tailscale, which provides the secure (HTTPS) address that phone browsers require for `AudioWorklet`, the feature expected to do the slow-down. The owner needs Tailscale on the phone.
- The app listens on the PC itself only, and Tailscale forwards to it. It is not opened to the home network or the public internet. There is no login, so access rests on the owner's private Tailscale network. **[Call]**

## Hard parts to prove first

1. **Phone memory.** Six stereo parts of a five-minute song, fully unpacked in the browser, take about 660 MB. That could crash a phone tab. The player must not depend on holding all of it unpacked. Options include loading in short chunks or preparing audio on the PC. Prove this on the owner's real phone (Chrome on Android) before building the rest of the player. The owner has to take part, so plan a checkpoint.
   If the phone can't slow six parts live well enough, the fallback is to prepare slowed versions of the parts on the PC. This keeps mute and volume instant, at the cost of storage and processing time. **[Call]**
2. **Slow-down quality and sync.** Six parts slowed together, at 50–100%, staying in step with each other and the click. Drums are the hardest to slow cleanly. The owner's ear is the test, on 1:46–1:59 at 70% and 50%.
3. **Compressed parts must line up.** Some formats add a little silence at the start of a file. Whatever format is chosen, all parts must start at exactly the same moment as the beats.

## Left to the builder

- Web framework, front-end tooling, storage format and database.
- Slow-down library and audio format for the parts, within the constraints above.
- Exact progress reporting, code structure and test tooling.

## Done when

- the test song can be added, split, and played on both the PC and the owner's phone.
- Drums and piano can be muted while the rest plays, and 1:46–1:59 can be looped at 70% with no audible gap or drift.
- The click follows every tempo change, and the known messy spots can be fixed on the PC and stay fixed after a restart.
- Closing the app and reopening the song on the other device restores its settings.
- A second song can be added while the first is playing without interrupting it.
