# Click: set loudness by tapping the notes

Status: draft for review. Items marked **(my call)** were chosen by the writer, not the user.

## Why

The drummer practises made-up paradiddles and wants to move the accent to any note: the first, then the second, then the third. Today Click stores loudness per beat only, in a separate editor inside the Meter and sound sheet, and every note between beats shares one level. In sixteenths, notes 2 and 3 can't be accented at all.

Real use: **phone on a stand, sticks in one hand, a finger of the other hand tapping.**

## Goals

- Tap a note on the Click staff to change its loudness: accent → normal → ghost → mute → accent.
- Every note can be set, on the beat or between beats.
- It works stopped and playing.
- Notes too small for a finger get a bigger way in.
- Saved presets, last-used settings and old backups sound exactly as they do now.

## Non-goals

- Editing notation in Drill, or any change to how Drill sounds.
- Sticking letters, flams or drags on Click; patterns longer than one bar.
- Painting several notes with one drag.

## Failure, even if it works

- Tapping often changes the neighbouring note.
- Changing a paradiddle needs a sheet or an extra tap on a 390 px wide phone.
- A muted note disappears, so it can't be brought back.

## Decided with the user

1. Four states in the order above. Normal is a plain click, quieter than the accent.
2. **Mode A, direct:** the screen stays as it is and each note is tapped where it stands. The whole height of the staff line above and below a note belongs to that note.
3. **Mode B, open a beat:** used when notes are too small. The whole bar stays visible; tapping a beat opens it big underneath with its notes to tap. Tapping the open beat again closes it.
4. The app picks A or B by size. There is no setting for it.
5. The accent boxes in Meter and sound go away. "Click on 2 and 4" and "Subdivision clicks" stay as shortcuts.
6. Ghosts have brackets wherever they fall, not only on beats.
7. With all notes between beats muted, they show as rests and can be tapped back. This replaces today's behaviour, where the bar collapses to plain beats and the label under the meter changes to match. The label now always names the chosen subdivision.
8. Changing the subdivision keeps the loudness of the beats and resets the notes between them to one level.

## Choosing A or B

Use A when each note's column is at least **32 CSS px** wide as drawn, otherwise B.

This is a compromise the user has accepted, to be tuned on a real phone, so keep it as one named constant. About 24 px is the WCAG 2.2 AA minimum and 44 px the AAA level. Published thumb studies find errors level off around 7.7 mm (about 46 px) for repeated taps. 44 px would put a 4/4 paradiddle in B on every upright phone. 32 px is acceptable here because the target is tall and a wrong tap is undone by tapping on.

This is a deliberate exception to the 48 px rule in `apps/studio-web/DESIGN.md`; record it there.

Estimated column widths with the current staff geometry:

| Bar | 390×844 | 412×800 | 360×640 | 844×390 | 1180×820 |
|---|---|---|---|---|---|
| 4/4 eighths | 48 A | 37 A | 32 A | 37 A | 62 A |
| 4/4 sixteenths | 36 A | 33 A | 22 B | 29 B | 48 A |
| 4/4 quintuplets | 30 B | 28 B | 19 B | 24 B | 48 A |
| 8/4 quintuplets | 20 B | 16 B | 14 B | 18 B | 39 A |

**Update after the audit:** notes now spread out to fill the line, and the bar takes another line if that makes them tappable. 4/4 eighths, triplets and sixteenths are A on all five screens; 4/4 quintuplets are A at 412×800, 844×390 and 1180×820. The table shows the widths before that change.

4/4 sixteenths must stay in A at 390×844 and 412×800. If drawing brackets needs wider slots, check that first.

The size must not depend on loudness. Today the staff gets shorter when no beat is accented, so one tap could resize it under the finger and even switch modes. Always keep the space for the accent wedge **(my call)**; bars without accents draw slightly smaller than now.

The mode follows the closed layout, so opening a beat never flips it. It is recalculated on resize and rotation. While a beat is open the mode is fixed, because hiding rows makes the staff taller; rotating the phone closes the open beat **(my call)**.

## Mode B layout (my call)

- Closed: the staff looks as it does today and each beat is one target.
- Open, upright: the bar refits into the top of the staff area and the open beat sits below it, each note at least 48 px wide and the row at least 88 px tall. If the staff area is too short for both, the preset and trainer rows hide while a beat is open. The bar counter, time and dock stay.
- Open, sideways phone: the bar takes the left half of the staff band and the open beat the right half.
- The open beat stays marked in the bar. It does not follow playback; the live highlight shows in both places when that beat plays.
- Tapping another beat opens that one instead. Changing meter or subdivision closes it.
- In a very dense bar the beats in the shrunken strip can be narrower than 48 px. That is accepted; 24 px is the floor.

The approved mockup had these proportions, without the preset and trainer rows.

## Sound

- Each click between beats plays at its own level. Beats use `accents`, as now.
- A change made while playing is heard from the next beat not yet scheduled, as setting changes are today. Tempo, bar count and practice time carry on.
- The gap trainer still silences whole bars, and Mute click still silences everything without changing the stored pattern. A count-in still ignores the pattern.

## Data (my call)

Keep `accents` (one level per beat) and `subdivisionLevel`. Add to `MetronomeSettings`:

`between: AccentLevel[] | null` holds the notes between beats in playing order, `beats × (subdivision − 1)` entries. `null` means all of them use `subdivisionLevel`, which is how every existing setting reads.

`normalizeSettings` owns these rules:

- Missing, wrong length, or containing an unknown level: `null`.
- Subdivision 1: `null`.
- All entries equal, and normal, ghost or mute: `null`, with `subdivisionLevel` set to that level. One sound then has one stored form, so tapping a note round to where it began does not leave a preset marked "(edited)".

Edits:

- Changing the number of beats keeps the remaining beats' notes. New beats get normal on the beat, as now, and `subdivisionLevel` between.
- Changing the subdivision sets `between` to `null`.
- "Subdivision clicks" sets every note between beats and clears `between`. While the notes differ, none of its options is selected.
- "Click on 2 and 4" changes the beats only, as today.

Places that must respect the new field:

- Loading a preset merges it over the current settings, so an old preset with no `between` would keep the pattern on screen and play with the wrong accents. Normalise the preset on its own before applying it, and use the same result for the "(edited)" comparison.
- The real repository normalises last-used settings on load, but the test fakes do not. An absent field must be safe.
- `useClickMute` must silence `between` as well.
- `exerciseSettings` and `rankTestSettings` spread a base. Drill passes defaults or its own settings today, so nothing leaks now; set `between: null` in both so it can't later.
- Presets and backups store settings as they are. No database or backup version change is needed; add tests with old data.

## Access

- Each note is a real button over the drawing, named like "Beat 2, note 3: ghost". In B each beat is a button that reports whether it is open.
- One tab stop for the staff. Left and Right move between notes, or between beats in B.
- Enter changes the focused note, or opens the beat. Space stays Play/Stop and Up/Down stay tempo, as everywhere in the app.
- State never depends on colour: wedge, plain note, brackets, rest.
- The staff's text description lists the level of every note, not only of the beats.

## Finding the feature (my call)

Where the accent boxes were, the sheet says: "Tap the notes on the Click screen to set how loud each one is." Nothing is added to the playing screen.

## Checks

- Unit tests: normalising, the timeline with mixed levels, old settings sounding the same, an old preset loaded over a mixed pattern of the same length, no leak into Drill, Mute click.
- Component tests: the cycle, muting and restoring, A and B either side of 32 px, no resize when the last accent goes, opening and closing, keyboard, labels.
- Existing tests that describe the old behaviour need changing, mainly the accent boxes in `SettingsSheet.spec.tsx` and `MetronomeScreen.spec.tsx`, and the muted-subdivision cases in `click-notation.spec.ts` and `note-label.spec.tsx`.
- Look at every size in the table in a browser, in both modes, while playing.
- On the user's phone on its stand: do paradiddle taps land? Tune the 32 px constant from that.
- Update `DESIGN.md`: Click staff, Accent editor and the target-size rule.

## Left to the builder

File layout, how A and B share drawing code, exact slot widths and bracket spacing, and the press feedback, within `DESIGN.md`.

## Working notes

Another session has been editing the YouTube song screen in this worktree. This work should not need `apps/studio-web/src/songs` or `LoopTrack`.
