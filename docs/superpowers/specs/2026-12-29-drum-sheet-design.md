# STEM writes a draft of the drum sheet

**Design of 2026-12-29.** Plan: `../plans/2026-12-29-drum-sheet.md`. Trial this builds on: branch `test/drum-sheet`, `stem/docs/experiments/2026-12-29-drum-sheet/`.

## What the owner gets

A small button on the video page, `Sheet`, swaps the video for the drum sheet of the song. The sheet runs along with the sound of STEM. Notes STEM isn't sure of are grey.
On the phone one can add, remove and confirm notes. Songs that are already in STEM get their draft too, when the PC has nothing else to do.

## Decided by the owner

- STEM's draft comes first. An own Guitar Pro or MusicXML sheet with a song comes later.
- All notes are shown, the unsure ones in grey, and they can be corrected.
- While the sheet shows, the video is away completely.
- Every visit starts with the video; remembering the last view is a small step later.
- A bar the person called right stays exactly as it was when a better model comes.
- Doubtful songs (like Snowman) may still be opened with `Show it anyway`.
- Corrections are kept apart from the draft, never overwritten, seen only by the person who made them, and serve later for improving the program.
- **The app may be sold later.** ADTOF (CC BY-NC-SA 4.0) won step 1 over Dettato, so nothing outside one program on the PC may know which model it is, and all ADTOF drafts will be deleted before a sale (starting a commercial replacement some weeks earlier).

## What was measured for this design

Measured in step 1 (`stem/docs/experiments/2026-12-29-drum-sheet/rules.md`) with the real `find_hits.py` (ADTOF) and Dettato (`kit.onnx`, Apache 2.0) across the four Synology songs, five CC BY 4.0 songs split by STEM, and twelve STEM-split Groove MIDI mixes. "%" counts right and missed notes together (F1), `score.py` grouping (kick, snare, tom, hi-hat+cymbal), with one fixed offset for the whole song.

| Question | Result |
|---|---|
| Does Dettato (Apache 2.0) hold the bars? | **No.** C.h.a.o.s.m.y.t.h. reaches 80.7 % whole / 77.6 % >bar 80 out-of-sample (82.7 % / 79.2 % ceiling), fails Doubt on 3 songs (Ophelia, Viva La Vida, Funkorama) and Sureness (38.5 % grey), and takes 2× as long. **ADTOF wins step 1** |
| Do steady bars repair C.h.a.o.s.m.y.t.h. after bar 80? | **Yes.** With `price = 3`, bar-aligned F1 jumps from 72.6 % to **86.7 %** whole (**86.5 %** with `drums+mix_hh`) and from 29.2 % to **84.8 %** after bar 80; all 120 bars have 4 beats, bar 1 at `1.06 s` |
| And Welcome To The Black Parade? | **Yes.** After the slow beginning (bar 66+), **71.8 %** (68.0 % across 5 families) with steady bar 35 aligning to GProTab bar 67 at fixed offset `+1.0` across all ten 32-beat windows; bars begin in the right place |
| Which hi-hat for The Fate of Ophelia? | Drums track: 13.0 % found. Drums track plus the full song's hi-hats: **87.0 % found, 93.1 % right** (85.8 % overall) |
| May the full song add snares too? | No. Right snares fall from **100.0 %** to **82.4 %** |
| Does score + hearing agreement show what is sure? | **Yes.** Plan's original rank-third table misses (87.5 % white / 61.4 % grey); a simpler rule (`both` +0.15, `mix` hi-hat +0.20, `drums`-only −0.15, white ≥ 0.70 & ≤ 45 ms) gives **90.5 % white, 51.3 % grey, 17.2 % grey share** (GProTab; 90.2 / 46.3 / 17.2 % BitMidi) |
| What sets non-kit songs apart? | Snowman has 69 % hi-hats 21.4 dB below kicks (`soft`); Viva La Vida and Clean Soul trigger `few`. Loud hand drums (*Allada*, djembe) slip past `soft`/`few` (9/10); adding `tom > snare` catches them (10/10) |

All steady-bar numbers hold with **one** fixed offset for the whole song. Ophelia's reference rests on 11 preview bars. Step 1 results and open owner choices (confirming the simpler sureness rule and whether to add `tom > snare` for hand drums) are in `stem/docs/experiments/2026-12-29-drum-sheet/rules.md`.

## 1. On the PC

### One more task in the existing list

Drafts use the list that finds sections: same claim, same tries, same stopping within seconds when a song arrives. Order: drum marks and sections, then **hits**, then the comparison model.
It never touches a song's `status`, `progress` or `error`.

| | |
|---|---|
| Runs on | the processor with two threads and the lowest priority. The graphics card and its "is there room" check aren't needed |
| Hears | the drums track, then the sum of the six stored parts |
| Time | 11 to 22 s per song in the real worker image on two CPU threads (both hearings + FLAC decoding) |
| Memory | 306 to 362 MiB peak RSS in the real worker image (limit 1,536 MiB) |
| Fails | three tries, 10 minutes or an hour apart, like sections. After that the song has no sheet from this version, and plays as always |
| Same again | same version means same answer. A new version runs for every song again, newest song first |

ADTOF's file is 2 MB. The worker downloads it from its maker with a fixed address, size and SHA-256, like the section models. It is **never in the repository or the image**.

### A model that can be replaced

`find_hits.py` is the only program that knows ADTOF. It translates what the model says into the format below. A replacement is another such program with another name and version.
Everything after it reads only `hits`.

| Field | Meaning | Why it fits another model |
|---|---|---|
| `t` | seconds in the split | |
| `kind` | `family` or `family.detail`: `kick`, `snare`, `tom.high`, `hihat.open`, `cymbal.ride` | ADTOF says only `hihat` or `cymbal`. A finer model adds the detail. An app that doesn't know a detail shows the family |
| `strength` | 0 to 1, how hard it sounds beside the same drum in this song | each program maps its own scale |
| `sure` | 0 to 1: **the share of such notes that turned out right** when compared with sheets | every model has its own idea of certainty, but this means the same for all of them. So grey keeps its meaning |
| `doubt` | for the whole song: nothing, `soft` or `few` | see "Not worth showing" |
| `heard` | the model's own answer, kept but read by nothing else | for improving the rules later without guessing |

The model's name and version are stored with every draft. The task's name is `hits.adtof`; the NAS treats every `hits.…` alike.

### When the model changes

- Every song gets a new draft when the PC is free. Until then the old one stays. The newest run is shown, whichever model made it.
- **Corrections stay.** They say "at 63.42 s a snare is struck" or "no snare here", with the bar they were made in. They don't name a note of the old model, so they are laid over the new draft in the same way.
- A finer model keeps its detail where the person only said `cymbal`. Where the person said `cymbal.ride`, the person wins.
- A bar the person called right stays exactly as it was.
- **Before a sale:** drafts of `hits.adtof` can be found by their name and deleted. Whether corrections made on top of them may be used for training must be looked into first: a confirmed bar contains
  the model's notes. Every correction therefore remembers which draft it was made on.

### Combining the two hearings

Kick, snare, toms and cymbals come from the drums track. The hi-hat comes from both: a hit the two have within 50 ms counts once. What the full song hears of the other drums isn't added, but agreement makes a note surer.
This is ADTOF's rule and lives in `find_hits.py`. Another model may hear only one track.

### What "unsure" means

`sure` combines ADTOF's peak activation with whether both hearings heard the hit (`raw + 0.15` when heard in both, `raw + 0.20` for a hi-hat rescued from the full song, `raw − 0.15` when heard only in the drums track; clamped to `[0, 0.99]`). **A note is grey when `sure` is under 0.70**, or when it is further than 45 ms from the nearest place in the grid (90 % of the trial's notes are within 30 ms).

On the real reference songs this yields **90.5 %** white right, **51.3 %** grey right, and **17.2 %** grey share (GProTab; 90.2 % / 46.3 % / 17.2 % on BitMidi). Two people agree on 91 % of kicks and snares, so more isn't measurable.

### Not worth showing

| `doubt` | When | Song |
|---|---|---|
| `soft` | more than half of the notes belong to kinds that are 15 dB or more below the loudest kind | Snowman |
| `few` | notes in fewer than 8 bars, or neither snare nor hi-hat | Viva La Vida, which has timpani and a bass drum |

The draft is stored anyway. The app says: **"No drum sheet for this song. Most of the drums are too soft or unclear for STEM: brushes, hand drums, or none at all."** with `Back to the video` and `Show it anyway`.

## 2. From hits to a sheet

**The app builds the sheet**, from hits, beats and corrections. The PC only listens, and the NAS only stores.

- Bars can be repaired by an update of the app, without a new run and without STEM.
- A correction shows at once, also offline.
- `Count twice as fast` changes the sheet too: it is the same setting.
- The same code draws a short exercise later.

### Steady bars

1. The beats one feels, as the click does today (`felt-beats.ts`).
2. The usual bar is the number of beats that most bars have. If it is 2, two bars become one of 4.
3. The cheapest way through the song: a bar of another length costs 3, a bar start the detector heard but we skip costs 1, and one we add costs 1. So a few wrong bar starts are overruled, and a real change of metre, which repeats, wins. Metres 3 to 7 may switch at price 3 each way; a run of at least 4 bars in an accepted metre is steady, and anything shorter counts as odd.
4. A beat holds 1, 2, 3, 4, 6 or 8 places, the simplest that fits its notes, as in the trial. Songs felt in 6/8 get 6 eighths. Beats before the first bar start form one shorter pickup bar numbered 0 (not odd or unsteady), and the last bar is filled to its metre at the median gap of the last 8 beats, capped at the song's duration.

**Where it fails:** two or more bars of odd length within 8 bars make a stretch without steady bars. It is drawn with what was found, dashed bar lines and the words `Bars unsure`. Notes still stand at the right moment, because each
bar knows its time. If that is more than a fifth of the song, the app says "STEM can't find steady bars in this song." with the same two buttons. Without beats there is no sheet. Moving a bar line by hand comes later.

### How a note looks

| Heard | Drawn |
|---|---|
| Kick, snare | as usual |
| Tom, which one unknown | in the place of the middle tom |
| Hi-hat, open or closed unknown | × in the hi-hat's place, without `o` or `+` |
| **Cymbal, which one unknown** | **an open diamond above the staff**. A × there would claim a crash |
| Ride, crash, open hi-hat, high or low tom | their usual signs, as soon as a model or a person says so |
| Unsure | the same sign with a grey head, `--fg-dim`. Staff lines get darker than that, so grey notes don't sink into them |

All stems point up. Both signs are possible in alphaTab 1.9.0, which the app has: the pictures were drawn with it, with real notes of the trial.

## 3. NAS and gateway

- **Drafts** go into the tables of the sections, `section_runs` and `section_tries`, which hold any model. The owner's comparison page leaves out `hits.…`.
- **Corrections** get one new table, `sheet_marks`. That takes two releases: first room for schema 4, then the table (`stem/docs/deployment.md`). Like section corrections they stay when a song is deleted.
- In the answer about a song only a small `sheet` is new: its state, the run and when this person's corrections last changed. The hits, about 60 KB, are fetched only when those differ from what the phone has.
- `GET` and `PUT songs/{id}/sheet`. Sign-in as today: the device's pass, checked by the gateway and the NAS, and only for songs on the person's list. Two new lines in the gateway.

| Situation | What happens |
|---|---|
| Older STEM or older gateway | No `sheet`, or it can't be fetched: no button. If a sheet is on the phone already, it stays usable |
| Older app | Ignores the field |
| Older NAS, newer PC | It doesn't know `hits.adtof` and never asks for it |
| Older PC, newer NAS | Songs wait: "The drum sheet isn't written yet." |
| Offline | The normal page can't play STEM's sound then either. Corrections made before are sent later |
| Two phones | Every correction is sent and kept. For one place and drum the latest wins |
| Two people, one song | Same draft, own corrections. Nobody can tell that somebody else has the song |

On the phone the draft gets a table of its own, not a field in the song: a song is written again at every small change, and hits are large. The backup takes the corrections along.

## 4. On the phone

Pictures: `C:/Users/NvN/AppData/Local/Temp/sec/pictures-sheet`, 13 of them, also at 320x568.

### The button

48 px, beside `Fill screen`: two joined notes and `Sheet`, or a video frame and `Video` while the sheet shows. In fullscreen it stands in the left strip under `Exit`, as an icon in the strip's grey.
It is there for every song playing with STEM's sound. With the normal video there is none: the sound would be YouTube's, and its player may not be hidden. Under 360 px width the BPM number makes room for it.

Every visit starts with the video. Pressing the button always leads to the sheet's place, also when there is nothing to show yet, so it never does nothing:

| State | Words |
|---|---|
| Not written yet | "The drum sheet isn't written yet. STEM does that when the PC has nothing else to do. It appears here by itself." |
| Failed three times | "STEM couldn't write this drum sheet." |
| Doubtful | see above |

### The sheet

- **Same page, same controls.** Loop A to B, sections, speed, trainer, click, count-in, volumes and Drums work unchanged. Only the video's place is used.
- **It follows STEM's sound.** alphaTab has a mode for outside sound: it draws and moves the line, makes no sound and loads no drum sounds. Each bar tells it when it begins.
- The bar being played is tinted, an amber line runs through it, and its row is always at the top. The loop is tinted fainter. A loop may begin in the middle of a bar, and the tint then does too.
- **A tap jumps** to that note's beat. Outside the loop it turns the loop off, as on the timeline.
- Size as for Guitar Pro (`score-layout.ts`): a floor, so a small screen shows fewer bars and never smaller notes. On a phone that is one bar in a row upright and two sideways.
- Above it upright: `Bar 26`, the section's name, and `Correct`. Sideways `Correct` is in the head line.
- Fullscreen: only the sheet and the two strips. The timeline hides itself as over the video, and a tap brings it back.
- The count-in stands large over the sheet, as over a Guitar Pro score.

### The video meanwhile

It is **paused**, not only hidden: YouTube doesn't allow its player to run unseen. The sound comes from STEM and doesn't stop. On switching back the video jumps to where the sound is and runs along;
the existing follower evens out the rest in a few seconds. If one presses Play for the first time while the sheet shows, the sound starts without waiting for the video.

## 5. Correcting

`Correct` opens the bar that is playing. The sheet shows this bar, and below it (sideways: beside it) is **one beat, large**: five rows for the drums, one column for each place, every field 48 px high.

| Tap on | Does |
|---|---|
| an empty field | adds the note, sure |
| a grey field with `?` | makes it sure |
| a white field | removes it |
| `1` `2` `3` `4` | shows that beat. Dots say how many grey notes it has |
| `Notes 4` | how many places the beat has: 3, 4, 6 or 8 |
| `‹` `›` | the bar before or after |
| `Hear bar` | loops this bar until pressed again. The loop from before comes back afterwards |
| `Bar is right` | all of the bar's notes become sure, and it goes to the next bar with grey notes |
| `Undo` | takes back the last step, up to 20, also after closing the app |

So a wrong drum takes two taps: off here, on there. A grey note that is wrong also takes two. Fields for 6 and 8 places are narrower than 48 px on small phones. That is allowed as for the click's notes: the whole height belongs to them, and
a second tap undoes a wrong one.

`More > Song options` gets `Back to STEM's draft`, which asks first. It hides the person's corrections from that moment on. They stay stored, and `Undo` brings them back.

**Stored** is each statement, never the finished sheet: a drum is or isn't struck at a time, a bar is right with exactly these notes, start again, or undo. Each has the bar's beginning and end, the draft it was made on, and when.
Only bars called right are complete truth for training. Elsewhere silence doesn't mean "correct".

**First version:** all of the above. **Later:** which cymbal or tom, open hi-hat, ghost notes and accents, copying a bar, moving bar lines, correcting in fullscreen, remembering the sheet as the first view.

## 6. Doors kept open

- **Own sheets with a song:** the view takes bars with times and notes, wherever they come from. A Guitar Pro file would need times for its bars, nothing else.
- **Exercises from drum books and PDF:** the same view with bars without a song. Times then come from a tempo. Such a sheet has no grey and no corrections unless it asks for them.
- **Another model:** a new program beside `find_hits.py` and one entry in the list of models.

## 7. Licences

ADTOF is CC BY-NC-SA 4.0: not for commercial use. That goes into `stem/LICENCES.md` and beside the file's address, with the sentence that already stands there for sections: **before TempoDojo is sold, shows adverts or charges
for codes, ADTOF must be replaced and its drafts deleted.** The reference sheets of the trial stay outside the repository.

## Not in this design

Choosing the replacement for ADTOF, printing or exporting the sheet, sharing corrections, sheets for songs without STEM, training.
