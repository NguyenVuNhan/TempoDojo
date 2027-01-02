# Loop several sections: design

**State:** proposal, 2 January 2027. Three questions are open (at the end); the text follows my advice. Page to try: `assets/2027-01-02-loop-several-sections.html`, picture: `assets/2027-01-02-loop-several-sections.png`. No app code is changed.

The owner's words:

> Impeccable shape the action so that I can quickly set loop on multiple sections. My idea: - When open session menu, click on 2 sequential sessions will highlight their name and the range will switch there - When draging the range, it should easily snap into session

"Session" means section. These stand: one tap jumps there and loops, video full size, bar look and height, hiding after a few seconds.

## In short

- **First tap** loops that section at once, as today. **The next tap extends it** to the whole stretch between the two.
- **A dragged bracket is caught by a section border** within 12 px. Pull the finger up to place it just beside one.
- One rule for the fullscreen list, the marks above the line, the own sections below it and the rows in the Sections sheet.

## 1. Choosing with taps

A *choice* starts with a tap on a section and remembers that first one.

| Tap | Loop | Song |
|---|---|---|
| First | that section | jumps to its start |
| Another, later or earlier, with or without sections between | from the start of the earlier to the end of the later | goes on; only if it is now outside the loop it goes to A |
| A third, fourth ... | first section to the one tapped last, so it grows or shrinks | same |
| One inside the run | same rule: the run gets shorter | same |
| The first one again, after a run | only that section | same |
| The same one twice, or a double tap | no change | no jump |
| A different one within 300 ms of the first tap | ignored: a bounce of finger or stick | – |
| First tap on the section that already loops | no change; it is now the first one (question 3) | no jump |
| First tap on a section inside a longer loop | only that section | jumps to its start |

**The choice ends**
- 4 s after the last tap. Scrolling the list, or moving the mouse over it, starts the 4 s again.
- at once with a tap beside the list, Escape, a touch on the bar or a bracket, another button, or leaving fullscreen.
- made with keyboard or screen reader (`detail === 0`): no clock. It ends when the list closes, or when the focus leaves the marks.

**The list** closes when the choice ends. Before the first tap it has no clock, as today. After it closes, the controls stay 3 s more. A tap beside it only closes it. The 350 ms guard after opening stays. One section is not slower: the loop starts at the same moment and nothing more is needed. The price is that the list covers the picture up to 4 s longer.

**Count-in:** only a tap that jumps starts a count-in. Extending neither starts nor stops one. Another loop starts the trainer's pass count again, as today.

**Press and hold on the name** (the names that grow) stays as it is: it chooses one section.

**Mouse and keyboard:** Shift+click or Shift+Enter extends the loop that is on at once, without the first tap. In the list, Up, Down, Home and End move the focus. Shift+Space must not play or stop.

### What you see

| Where | What |
|---|---|
| List row in the loop | solid lime, black bold text. The first has the loop sign. Every section that lies fully inside counts, own ones too |
| Row playing now | a 12 × 14 px triangle left of the name and bold: white outside the loop, black inside. This replaces today's solid lime for "playing", so lime always means loop, as on the marks |
| Row only partly in a hand-made loop | lime name, no fill |
| After the first tap | 12 px line in the row: "Tap another to extend". The row stays 48 px high |
| Time left | a 3 px white line at the foot of the list runs out. Only `transform`. Not with reduced motion |
| Loop button, run on borders | "Verse 1 to Chorus 1" |
| Loop button, all else | times, as today, also for one section: its name already stands beside it |
| Section button | the section playing now, as today |
| Marks on the normal page | each letter in the run lime; the one playing white with a 3 px lime edge. With one section in the loop as today |
| Above the tapped mark | name and "Tap another to extend", then "Verse 1 to Chorus 1", until the choice ends |
| Song head, normal page | the run's name in place of "A 0:14 · B 1:14" |

List: 292 px wide at least (today 250), 34 px left of the names, rows 48 px.

Names stand in the Loop button only if they fit beside the **longest** section name of the song, so the button does not change form while playing. Otherwise the times. Its accessible description always has both.

The name of a loop is worked out, not stored: A within 0.06 s of a section start and B within 0.06 s of a section end. Same title for one section; otherwise "X to Y". Found sections go before own ones.

## 2. Borders that catch

**Where:** A catches on section starts, B on section ends, found and own. The nearest wins; on a tie the found one. A border that would make the loop shorter than 1 s does not count.

**How near:** 12 px on the screen on both sides, measured from the bracket, not the finger (a bracket keeps its distance from the finger). Once caught it holds until 16 px, so it does not tremble. Pixels, so it feels the same in a short and a long song.

**Very short sections:** same 12 px, nearest border. With 26 sections on an upright phone almost every place catches. That is meant; for anything between, pull up. **No sections:** nothing catches; 0.5 s steps as today.

**What you notice**
- The bracket jumps to the border and is drawn taller while held there: 26 px fullscreen, 28 px on the normal page. Let go and the bar looks as now.
- A label above the thumb and above the buttons: solid lime "Verse 2 ends 1:38" or "Chorus 1 starts 0:50"; black with the time alone where nothing catches. 36 px high, 16 px type, 106 px above the bottom in fullscreen, kept 8 px inside the screen.
- Android vibrates for 8 ms when it catches, not when it lets go. iPhones cannot.
- The Loop button's words move along. The white dot hides while a bracket is dragged.

**Just beside a border, on purpose**
- Pull the finger 60 px up from where it went down. Nothing catches, and the bracket moves a quarter as far as the finger, in 0.1 s. The label shows "1:39.4 exact" and stays above the finger. Back below 44 px the normal way returns, from where the bracket is. In an upright phone's turned fullscreen "up" turns along.
- Held still on a border for 0.9 s the label says "Pull up for exact".
- Mouse: the same, or hold Shift while dragging.
- **Tap a bracket:** it goes exactly where the song is, 0.1 s. No catching: this is how you set a loop by ear.
- Keyboard: arrows 0.5 s (Shift 2 s) as today. **New:** Page Up and Page Down go to the next and previous border.

**Moving the whole loop** (press and hold inside it): it keeps its length, and whichever edge is nearest a border catches.

**Scrubbing** and taps on the line never catch.

## 3. Undo, saved loops, corrections, accessibility

- **Undo:** if a choice replaced a run or a hand-made loop, "Loop replaced. Undo" shows for 6 s from the end of the choice. It brings back the loop from before the first tap, with on or off, not step by step. Replacing one single section offers none: that is one tap away. × keeps its Undo.
- **Saved loops** are kept as times, as today. Nothing new is stored, so old loops and backups work, and a run gets its name back on the next visit.
- **Saving a run:** the Sections sheet suggests "Verse 1 to Chorus 1" instead of "Section 3".
- **Sections corrected later:** the loop does not move by itself. If its edge is no longer on a border, the button shows times again and the row shows "partly". One tap sets it anew. If the list changes during a choice, the choice ends; the loop stays.
- **Screen reader:** rows are buttons with `aria-pressed` (in the loop) and `aria-current` (playing). Spoken after a tap: "Verse 1, looping. Choose another section to loop up to it.", then "Verse 1 to Chorus 1, looping". A bracket's value is "Verse 2 ends 1:38" on a border, else the time.

**By kind of song:** STEM, YouTube, own recordings and the drum sheet in fullscreen all use `FillBar`, `SectionStrip` and `LoopTrack`, so they get the same. The sheet's bar loop does not change. Guitar Pro tracks count in bars and pass no borders, so nothing changes there.

## For the builder

- One pure reducer, without React, for the choice; the list, marks and sheet rows only send it taps. One pure function for catching (`edge, px, px per second, borders, caught`).
- `LoopTrack` gets `borders` as an optional property. Without it, it works as today. A caught value must not be rounded to the 0.5 s step; `handleBracketChange` already rounds to 0.1 s.
- `FillSections` must stop closing in `choose`; `SectionStrip` `looping` must accept a run.
- Extending must not go through `loopFrom`, because that always seeks. Use the points and seek only when outside.
- The time limit must not take a list away while a finger is down on it.
- `DESIGN.md` changes with it: section names, loop in fullscreen, loop track.

### Tests

1. Each row of the tap table, in the reducer, with found and own sections mixed.
2. 4 s with fake timers: ends, starts again on scrolling, not for keys; each way to end it at once.
3. Extending calls no seek while inside; exactly one seek to A while outside; no second count-in.
4. Catching at 12 px yes, 13 no, held at 16, loose at 17; the same pixels with a 60 s and a 1200 s song.
5. Nearest of two; under 1 s refused; no sections; A only on starts and B only on ends; exact value kept, not the 0.5 s step.
6. Pulled up 60 px: free and a quarter; back below 44 px; the same turned. Shift with a mouse.
7. Moving the whole loop: either edge catches, the length stays.
8. Tapped bracket does not catch.
9. Words: run, one section, off a border, names too long, sections corrected under a saved loop.
10. Undo after a run was replaced; none after a single section; × as before.
11. Keys: arrows in the list, Shift+Enter, Page Up and Down, Escape returns the focus to the name.
12. Existing tests that say the list closes after one tap, or that a second press switches the loop off, change only if the owner agrees to questions 1 and 3.

Then on a real phone: 12 px and 60 px with a thumb, and the vibration.

## Tried

The page in real Chrome: touch at 844 × 390 and 390 × 844, mouse at 1280 × 800, fullscreen and normal page, with 11, 26 and no sections. Taps, catching, pulling up, carrying, Undo, keys, overlaps and errors were checked. The page's own switches take a 48 px strip off the app on phones. Not tried: a real phone, a real video, a screen reader.

**Judged once with the critique rubric: 33 of 40**, by the designer, so not independent.

| | | | |
|---|---|---|---|
| State visible | 4 | Recognise, not recall | 3 |
| Plain words | 4 | Quick ways | 4 |
| Control, undo | 4 | Simple look | 3 |
| Consistent | 3 | Recover from errors | 3 |
| Prevents errors | 3 | Help | 2 |

Repaired: the hint made the list jump wider; the label of the bar covered bracket B; a moving mouse made the next click get lost; nothing told you about pulling up. Left: on the normal page the marks are letters, so a run is read in the words above them; Shift is not announced anywhere.

## Questions


**1. What does the list do after your tap?** Your section loops at once in both cases.
- a) It waits 4 seconds for another tap, then closes by itself. **My advice:** one hand is enough, and with one section you have nothing extra to do. But the list covers the left part of the video 4 seconds longer than today.
- b) It stays until you tap beside it. Calmer, but always one tap more.

**2. What does a third tap do?** For example: you tapped Verse 1 and Chorus 1, then Solo.
- a) It moves the end: now Verse 1 to Solo. **My advice:** a wrong second tap is put right with one tap.
- b) It starts again: now only Solo.

**3. You tap the section that is already looping. What happens?**
- a) It keeps looping, and you can tap a second one to extend it. **My advice:** this is how you make a running loop longer. The Loop button switches the loop off.
- b) The loop goes off, as today. To make it longer you would tap the other section first.
