# Choosing drums and strokes, and getting louder or softer

Design of 31 December 2026, **approved by the owner on 31 December 2026**. Extends `2026-12-29-drum-sheet-design.md` and `2026-12-31-correct-by-ear-design.md`. Plan: `../plans/2026-12-31-drums-and-strokes.md`.

- **Page to tap:** `assets/2026-12-31-drums-and-strokes.html`. With `#signs` after the address it shows every sign.
- **Picture:** `assets/2026-12-31-drums-and-strokes.png`.

Where they and this text differ, this text counts. The page always has four notes to a beat, three bars and no sound.

## Decided by the owner

- The screen for choosing toms, cymbals and strokes, as they saw it, with **the signs of their picture** (section 2).
- **Buzz** was missing.
- "Accent, decent accross multiple notes/ bar": getting louder and getting softer over several notes or bars, drawn as a long wedge (confirmed by the owner on 31 December 2026).
- The `+` stands only on the first closed hi-hat after an open one, not on every closed one (owner's answer, 31 December 2026).
- A wedge counts for the whole drum kit and not for one drum (confirmed by the owner on 31 December 2026).

**My calls, the owner can change them:** the button's words and place, buzz shares its group with flam and drag, the wedge stands below the staff.

## 1. Screens and words

### The fields

As today, plus:

| | |
|---|---|
| Name of a row | is a button. Its second line says what a tap writes: `Crash 1`, `Closed`, `High`, `Normal`. The kick has no choice and is no button |
| Tap on an empty field | writes that drum, without a stroke |
| Tap on a white field | removes everything in it. On a grey one: makes it sure and leaves its kind alone, as today |
| Hold a field for 0.4 s | opens its choices. An empty field gets the row's drum first. Moving more than 10 px stops it, and letting go afterwards doesn't count as a tap |
| Letters in a field | `C1` `C2` `R` `B`, `+` `o` `P`, `H` `M` `L` (two at once: `M+L`), `RS` `X`. Small in the corner: `fl` `dr` `bz`, `>`, `( )` |
| Kind not known | no letters. A grey field keeps its `?` |

- **Row name pressed:** `Tom: a tap writes`, its choices, and "To change one field or add a stroke, press it and hold." A choice closes it. It lasts until correcting ends.
- **Field held:** `Snare at 3 &`, `Done`, then these groups, and `Remove this note`:

| Group | For | Choices |
|---|---|---|
| `Which one, or more at once` | cymbal, tom | `Crash 1` `Crash 2` `Ride` `Ride bell`; `High` `Middle` `Low`. The last one can't be switched off |
| `Which one` | hi-hat | `Closed` `Open` `Pedal` |
| `How it is hit` | snare | `Normal` `Rimshot` `Cross-stick` |
| `Loudness` | all | `Normal` `Accent`; snare also `Ghost` |
| `Flam, drag or buzz` | snare, tom | `None` `Flam` `Drag` `Buzz`, one of them |

A stroke belongs to the field: with two toms at once it counts for both. If the kind isn't known, none is lit. A plain `snare` counts as `Normal`; a tap writes `snare`. Every choice shows on the sheet at once and is one `Undo`. Any choice makes a grey note sure; only opening doesn't.
The keyboard's menu key, or a right click, opens the choices too. `Escape` closes what is open first, and correcting last.

### Louder, softer

The bottom row becomes `Louder, softer` and `Bar is right`. The first puts **tall columns in place of the fields**, one for each note of the beat. A tap there means a moment, never a drum, so no note can change by accident. Small bars in each column show what is played.
Beats 1 to 4, `‹` `›`, `Undo` and the hearing row go on working.

| Moment | Line above the columns | Bottom |
|---|---|---|
| Opened | "Tap the note where it starts." With one in this bar: "Tap where it starts, or a marked one." | `Louder` `Softer`, `Start` and `End` off, `Done` |
| Start chosen | "Now tap where it ends. ‹ › change bar." | the same, `Cancel` |
| Both chosen | "Tap a note to move the end." | `Louder` `Softer`, `Start bar 24, 4`, `End bar 25, 1`, `Remove` `Done` |
| Same note twice | "Start and end need two notes." | unchanged |
| Removed | "Removed. Undo brings it back." | as when opened |

- `Louder` is chosen at first and can be changed at any moment. The order of the two taps doesn't matter.
- It is stored with the second tap. After that a tap moves the end; `Start` makes taps move the start, and goes to its bar and beat.
- **Changing one later:** `Louder, softer`, then a tap on one of its tinted columns. A column where one ends begins a new one, so louder can run into softer.
- **Two never lie over each other.** A new or moved one replaces what it covers; `Undo` brings that back. Touching ends are fine. Two touching ones of the same direction look like one.
- The place it takes is the same in every step and the same as the fields', so nothing moves under the thumb.

One way only. Rejected: a sixth row of fields (no room at 320 × 568), dragging across the sheet (needs a second hand, can't cross to the next bar), and an entry among a field's choices (a wedge isn't about one drum, and it is hard to find).

### Sizes

Measured on the page at 390 × 844 and 320 × 568: nothing cut off, nothing scrolls, every button 48 px high, the sheet 314 and 104 px high. Columns are at least 90 px high. With 6 or 8 notes to a beat columns get narrow, as fields do today.
Sideways (844 × 390) the columns take the fields' place at the right. **That isn't drawn yet**; step 5 checks it.

## 2. Signs

The staff's lines are numbered from the top, 0 to 8 by half spaces.

| What | Sign |
|---|---|
| High, middle, low tom | filled head at 1, 2, 5 |
| Crash 1 | × at −2 on its own short line |
| Crash 2 | × at −4 on its own short line, with a second one below it at −2 |
| Ride, ride bell | × and filled diamond at 0 |
| Hi-hat closed, open | × at −1, with `+` or `o` **above the stem** |
| Hi-hat pedal | × at 9, **with a stem** |
| Rimshot, cross-stick | head with a slash; **circled ×**, both at 3 |
| Ghost, accent | in brackets; `>` above the stem, over a `+` or `o` |
| Flam, drag | one small note with a slash, two small beamed ones without, **with a slur** to the main note |
| Buzz | `z` on the stem, above the highest head |
| Louder, softer | wedge below the staff. Over a bar line it goes on in the next bar |
| Hi-hat or cymbal not known | as today: × without `+` or `o`; open diamond |

**A `+` stands only on the first closed hi-hat after an open one**, not on every closed one. Eight of them in a bar say nothing new and hide the `o` and `>`. STEM only says "hi-hat", so its drafts stay without; a `+` appears where a person said `Closed` after an open one, also by a tap. Only the drawing changes, nothing stored.

### Tried with alphaTab 1.9.0, the app's version

| Sign | How |
|---|---|
| Rimshot, cross-stick | heads `NoteheadSlashedBlack1`, `NoteheadCircleX` |
| Second short line, pedal's stem | by themselves, from the staff line |
| Buzz | `beat.tremoloPicking` with `TremoloPickingStyle.BuzzRoll`, `marks = 1` |
| Flam, drag | `GraceType.BeforeBeat` (slashed), two `GraceType.OnBeat` (not slashed); slur with `slurOrigin`, `slurDestination` |
| Wedge | `beat.crescendo`; it is drawn below the staff |
| `+`, `o` | **not** `techniqueSymbol`: alphaTab draws only five fixed ones there. `beat.text` works and keeps room free |
| `>` | **not** `accentuated`: alphaTab puts it opposite the stem, so below. A chord called `>` without a diagram works, in a line of its own above `beat.text` |

Today an open hi-hat is drawn as a circled ×. That is now the cross-stick, so the open hi-hat changes to × with `o` in the same step.

## 3. What is stored and sent

### Kinds

Already known: `tom.high|mid|low`, `hihat.closed|open|pedal`, `cymbal.crash|ride`. New: `cymbal.crashtwo`, `cymbal.bell`, `snare.rim`, `snare.cross`, `snare.normal`. STEM takes them today. A digit in a kind isn't allowed, hence `crashtwo`.
`snare` means normal too. `snare.normal` is only said to take a rimshot or cross-stick back, because a kind without detail keeps the detail that was there.

### Statements

```ts
export type Sign = 'accent' | 'ghost' | 'flam' | 'drag' | 'buzz';       // the PC editor's name, with two more
{ say: 'is'; t: number; kind: string; also?: string[]; signs?: Sign[] }
{ say: 'right'; notes: [t: number, kind: string][]; signs?: [note: number, signs: Sign[]][] }
{ say: 'swell'; t: number; to: number; way: 'louder' | 'softer' | 'none' }     // new
```

- **One `is` says all about one family at one moment.** Middle and low tom: `kind: 'tom.mid', also: ['tom.low']`. So one field is one statement, the newest wins between two phones, and one `Undo` takes it back.
- `kind` with a detail replaces `kind` and `also`; without a detail both stay. `signs` given replaces them, also with `[]`; not given, they stay. So a tap on an older phone never wipes a stroke.
- The app sends `signs` with every choice, and leaves it out when a grey note is only made sure.
- `right` lists each drum of a moment by itself, the first one carrying the signs. Same family and same time become one note with `also` again. Without `signs` (an older phone) the signs and `also` of notes that stay are kept.
- **`swell`** goes from moment to moment, not from note to note: a new draft or a removed note doesn't touch it. `bar` is the bar it starts in. It replaces every earlier one it overlaps by more than 50 ms. `none` only takes away. Moving is `none` over the old place and the new one, in one step.
  It isn't removed with `undo`, because `Undo` couldn't bring it back then.
- `accent` and `ghost` exclude each other, and so do `flam`, `drag` and `buzz`. If both come, the later in the list counts. Words an app doesn't know are kept and not drawn.

```ts
export interface SheetNote { t: number; kind: string; sure: boolean; also?: string[]; signs?: Sign[] }
export interface Swell { from: number; to: number; way: 'louder' | 'softer' }
export interface DrumSheet { unit: 4 | 8; bars: SheetBar[]; swells?: Swell[] }
```

A place still holds one note of each family, so bars, similar bars and `Bar is right` keep working on it. An end is drawn at the nearest place of the sheet.

### Older apps, older STEM

What the code does today: an older **STEM** refuses a whole batch if one statement has a field it doesn't know, and the app would try that batch for ever. An older **app** drops fields it doesn't know, but throws the **whole sheet** away for one unknown `say`. So:

| Situation | What happens |
|---|---|
| New app, older STEM | `sheet` in the answer about a song gets `writes: 2` from the new STEM. Without it the app looks as today: no choices, no `Louder, softer`. So nothing unknown is ever sent |
| Older app, new STEM | `swell` statements never stand in `marks` but in a list of their own, `swells`, which an older app doesn't read. It shows one drum of each family, without strokes and wedges |
| Older app corrects | its taps have no `signs`, so strokes stay. Removing a note removes its strokes too |
| App updated on the phone | what was stored before lacks the new fields. The stored sheet gets `format: 2`; without it the sheet is fetched again once. Unsent corrections stay |
| STEM put back to the version before | it would show `swell` in `marks`, and older apps would lose the sheet until STEM is new again. The new app skips statements it doesn't know. Nothing is lost |

No new table or column, and no change to the gateway: it passes `songs/{id}/sheet` on as it is. The limits stay 50 statements and 15,000 bytes.

## 4. Together with what is there

- **Bars that look the same:** choosing another drum or stroke is a change like any other and is offered for the other bars. **Only what was changed is copied:** a new stroke goes onto the drum that is there, a new drum keeps the strokes that are there. Which bars are offered doesn't change. In the list: `Snare at beat 3 &: Buzz`, `Tom at beat 4 &: Middle + Low`.
  **Wedges are never offered:** they belong to a place in the song.
- **Undo:** each choice, each second tap, each move, each turn and each removal is one step, up to 20 as today.
- **`See bars`, `Put back`, `Change it again`:** strokes come and go with their note. Wedges aren't part of it.
- **`Bar is right`** keeps the bar's drums and strokes exactly, and says nothing about wedges.
- **`Back to STEM's draft`** takes strokes and wedges away too, and `Undo` brings them back.
- **Hearing** doesn't change: the song sounds, not the sheet.
- **For training:** strokes in a `right` bar are truth. A missing stroke there is not proof that there was none: nobody is asked about strokes before pressing it.

## 5. What the PC editor shares

- The names `Sign` and `signs`, now with `drag` and `buzz`; `also`, `swells`, the new kinds, and all drawing in `sheet-score.ts`. `My sheet` is a `DrumSheet`, so it stores all of it.
- Its `layMarks` follows the rules above. `swell` is laid over it like the others.
- **To change in its design before it is built:** `Sign` in section 4 comes from here. "One place holds one note of each family" stays, with `also` for a second tom or cymbal. "Rolls and buzz rolls" leaves the list of what it doesn't have. Its keys for the new signs are its own decision.
- Its file for Guitar Pro 5 must be tried again with buzz, two toms and wedges. Whether that format can hold them isn't checked.

## Not in this design

Strokes heard by STEM itself; choking a cymbal, splash, china and cowbell; rolls over several notes; loudness steps such as `p` and `f`; a wedge for one drum; dragging a wedge on the sheet.
