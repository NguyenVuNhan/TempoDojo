---
name: TempoDojo Studio
description: A stage monitor for one drummer; the tempo is the screen.
colors:
  bg: "#000000"
  black: "#000"
  panel: "#0d0d0d"
  line: "#2a2416"
  edge: "#6b6b6b"
  fg: "#f4f4f4"
  fg-soft: "#b0b0b0"
  fg-dim: "#858585"
  amber: "#ffb000"
  amber-fill: "#2a1d00"
  amber-edge: "#b37b00"
  amber-dim: "#c48d00"
  lime: "#c8ff00"
typography:
  display:
    fontFamily: "HUD Mono, ui-monospace, Roboto Mono, Menlo, monospace"
    fontSize: "min(56cqi, 118cqh)"
    fontWeight: 800
    lineHeight: 0.8
    letterSpacing: "-0.04em"
    fontFeature: "tnum"
  counter:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "clamp(1.5rem, 7.6vw, 2.5rem)"
    fontWeight: 800
    lineHeight: 1
  headline:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "1.75rem"
    fontWeight: 800
    lineHeight: 1.1
  title:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.2
  control:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "1rem"
    fontWeight: 700
    lineHeight: 1.1
  body:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
  label:
    fontFamily: "HUD Mono, ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.2
rounded:
  control: "8px"
  frame: "18px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  gutter: "clamp(18px, 4.8vw, 32px)"
---

# Design System: TempoDojo Studio

## Overview

**North Star: "Stage HUD"**

A phosphor display on a stand in a dim room, read from the drum throne with sticks in hand. Amber digits and controls glow on true black. The visual target is a mockup the user chose; Gemini designed and built the screens from it.

Tokens live in `src/styles.css`. The playing screens share `src/hud/`.

## Colors

- **Black** (`--bg`): every ground. No grey panels; hairlines (`--line`) divide.
- **Amber** (`--amber`): tempo, notes, live state, control labels. **Amber fill / edge / dim**: the ground, border and resting text of every control.
- **Lime** (`--lime`): the status line, song tracks, loop brackets and song controls.
- **Grey** (`--fg-soft`): small labels and prose only.
- `--accent` resolves to amber, or to lime inside `.song-screen` and `.songs`. Use it for selection and focus.

### Named Rules

- **The Two Phosphors Rule.** Amber is the metronome, lime is the song and the status. Nothing else is coloured.
- **The Solid Means On Rule.** Resting controls are outlined on a dark tint; anything on, selected or sounding is solid with black text.
- **The One Job Rule.** In one view a fact is shown once and a value has one control. A second control stays only when it does what the first cannot: a bracket for the hand and a number for the exact bar, a tap for a tempo you hear and a pad for one you know. When something else owns a value, its control is disabled: the speed-up trainer owns the Click tempo, the loop trainer the song speed.
- **The Second Signal Rule.** State never rests on colour alone: accents are counted ticks, Stop changes shape and word, mute gets a cross.

## Typography

One face: Martian Mono, variable, self-hosted, locked to its 75 % width in `@font-face` because the `font:` shorthand resets `font-stretch`. Tabular figures are set on `body`. Labels, headings and controls are spaced capitals; paragraphs stay sentence case at 14 px or more. No label is under 12 px. One exception: in the section names held open, the names far from the finger get as small as the room asks (about 10 px for 26 on a 375 px high phone); they are read once they grow.

## Layout

- Locked to `100dvh`; only the deck scrolls. The mode switcher is the title line (`CLICK // DRILL // SONG`); the status line is the last row, under the dock.
- Hero: digits left, BPM over the meter right, tempo pads. Deck: context for the mode. Dock: TAP TEMPO over Play and Mute.
- **Click**: tempo, the bar as notation, session, dock. The bar takes the room that is left; sideways it runs the full width on top.
- **Drill**: the notation is the screen. Title, tempo between its pads, two options and the dock are strips around it; everything read before playing (targets, tip, log, rank test, counts, click sound) is in the Targets & tip sheet. Short phones get a one-row dock; a landscape iPad runs the staff full width over the tempo and controls.
- **Song** puts the score or video above the loop track and the controls. Speed, tap tempo and the loop trainer are in the Speed sheet, also reached from fill screen. From the top it holds the speed large, with the BPM if known, between two pads (−1 and +1; −5 and +5 on a YouTube song), the speed track, four quick speeds, Guitar Pro's tap button and the loop trainer. Track and quick speeds fit without scrolling. Song options holds exact bars, count-in, click, tracks and sections. From 640 px the track and controls share one line. A phone on its side hides the mode bar and status line. A YouTube song split by STEM adds a Drums switch, off at first and kept with the song. It sits on a second row upright and joins Play from 640 px.
- **Fill screen** keeps the largest 16:9 picture, with controls on a dark gradient at the bottom, nothing shaded at the sides, and no blur. Upright the whole screen turns. All settings stands in the top left corner and the view switch in the top right one, 14 px down and 16 px in, each on its own dark round ground so that YouTube’s title or a white picture behind it does no harm. A speed other than 100 % stands beside All settings. The line sits 38 px above the safe bottom edge, with 26 px at either end. It is 2 px thick, white where played, 38% white ahead, with 4 px gaps at chapter boundaries, a 12 px lime dot and 14 px brackets. The bar takes the bottom 52 px. Button targets run from 52 to 100 px up. The row puts the elapsed and total time, section, Loop with its times, Drums or Click when present, and Exit 30 px above the line, in 16 px type. What can be chosen or switched is drawn 32 px high: the section name with an arrow, outlined; Loop, Drums and Click outlined while off and solid lime while on. Drums and Click carry their word, and a stroke through the sign while off. The section editor takes the place of the time and name when docked, and Drums is then only its sign.
- **Showing and hiding**: a tap on an empty place shows everything at once, the next one hides everything, also while paused. It fades in over 220 ms and out over 160 ms and is then gone: a hidden button takes no touch. While playing it goes 3 s after the last touch. It does not go by itself while paused, while a finger holds the bar, or while the names, the list, a sheet or a keyboard focus is open. A mouse that moves brings it back.
- **Play and skip**: Play is a 72 px round button on dark ground in the middle. Two taps on the left or right 35 % of the picture skip 10 s back or on, each further tap 10 s more, and a sign shows the sum. A skip leaves the controls as they were. The loop stays on: a skip that would leave it lands on A. J and L do the same, and two “10 seconds” buttons show when reached by Tab.
- **A loop in fullscreen** is made with the brackets, as on the normal page, or by tapping sections. The Loop button holds the words: “Tap [ then ]” with the two brackets drawn as they stand on the line, then “0:25 – tap ]”, then “0:25–0:33” (or “Verse 1 to Chorus 1” for a multi-section run when it fits beside the song’s longest section name; its accessible description always has both); the times move along while a bracket is dragged. Until there is a loop, pressing Loop does the same as tapping that bracket; afterwards it switches the loop off and on. The × beside it, “Remove loop”, removes it and puts the focus on All settings. For 6 s “Undo” brings back a loop that was removed, or a run or hand-made loop that a section choice replaced (bringing back the loop from before the choice began, including after “start again”). Replacing one single section offers no Undo. An end less than 1 s from the start says that it is too short. They show and hide with the controls; the notice stays.
- **What a song does not have**: without sections “Add section” stands in the place of the name and opens the same Sections sheet as Song options. Without a drums track there is no Drums switch, as on the normal page; All settings says why, and where the drums can be taken out.
- **Over a YouTube picture** the controls leave the video at full size. The tap layer leaves 60 px at the top and bottom for YouTube. While shown, our controls cross its links on a dark gradient. Once hidden they take no touches there. A tap reaching YouTube or the black beside it shows the controls. For 300 ms after they reappear, a second tap cannot seek, set a bracket or press any lower button or Exit. A drag can still scrub. With YouTube sound, until the song clock moves or when it stands for 1 s during playback, the tap layer, Play and bottom group step aside. After our own seek, allow up to 5 s for playback to resume before stepping aside. While waiting, Exit moves to the upper right and a soft dark gradient keeps the top controls readable.
- **Section names**: a tap on the name opens the list of all sections (at least 292 px wide, 34 px left of the names, 48 px rows); one rule governs the fullscreen list, the marks above the line, the own sections below it and the rows in the Sections sheet. The first tap loops that section at once, jumps to its start, and shows “Tap another to extend”; a second tap extends the loop across the whole stretch between the two (seeking only when playback is outside, never starting or stopping a count-in). A third tap after a run starts again on that section, jumps to its start, and shows “Tap another to extend” again. Tapping the section that already loops as a single section keeps it looping without jumping and makes it the first one; the Loop button switches the loop off. A tap on a different section within 300 ms of the first tap is ignored as bounce. The list waits 4 s after the last tap (a 3 px white bar at its foot runs out with `transform` only, hidden with reduced motion; scrolling or moving the mouse over the list restarts the 4 s) and then closes by itself; keyboard choices have no clock. Shift+click or Shift+Enter extends the running loop at once; Up, Down, Home and End move focus in the list, Escape closes it and returns focus to the name, and Shift+Space does not play or stop. In the list, solid lime with black bold text marks every section fully in the loop (the first carries the loop sign), a 12 × 14 px triangle left of the name marks the section playing now, and lime text without fill marks a section partly in a hand-made loop; on the normal page, every letter in a run is lime, the playing letter in a run is white with a 3 px lime edge, the tooltip above the tapped mark shows the prompt or run name, and the song head shows the run name. Holding the section name in fullscreen for 0.3 s unfolds all names out of it, down the left side above the bar, to choose one section. The buttons and time step aside while the names are open. The name at the finger grows and turns lime, its neighbours less, and its start time and its part of the bar show. Letting go chooses it. Sliding away to the right (150 px, or 22 % of the stage where that is more) changes nothing. Only `transform` and `opacity` move; with reduced motion nothing glides. Far from the finger, very many names are smaller than 12 px.
- **Fill screen with the sheet** keeps 72 px clear on both sides and 92 px below the notes for the same controls. Top buttons stay 14 px down. Play is 64 px on the right. A touch brings the controls back and there is no double tap.
- **Drum sheet**. When STEM supplies the sound and knows about a draft, the 48 px button beside Fill screen shows joined notes and Sheet. In the sheet it shows a video frame and Video. Fullscreen uses the icon alone at the top right. The video pauses before it disappears. STEM keeps playing, and the same timeline and controls stay in reach.
- **Reading the draft**. Upright, the bar number and section sit above the staff. A phone shows one bar per row upright and two sideways. Grey heads (`--fg-dim`) mark unsure notes against darker staff lines (`--staff-line`). An open diamond above the staff means STEM heard a cymbal but could not tell which one. The current bar has a lime tint, the loop a fainter one. The amber line follows the sound. Tapping a beat jumps there and turns off a loop that excludes it.
- **Score size**: a floor, never a fit (`score-layout.ts`). A small screen shows fewer bars and rows, not smaller notes, and a tablet, which stands further away, gets larger notes. The row being played sits at the top, so the room goes to what comes next.
- **PDF**: the page is the screen. Upright, Previous and Next are a bar under it; sideways they stand on either side of it. Wide screens show two pages and turn two at a time. A phone on its side fits the page's width and scrolls.
- Landscape from 640 px: hero left, deck over dock right.

## Elevation & Depth

Depth is light, not shadow: `--glow-*` tokens on text, live notes and controls. Glow is static. Only opacity and transform animate.

## Shapes

8 px corners on controls, 18 px on sheets. No border around the screen: on a phone it takes room and flashes at the edge of the eye.

## Components

- **Count-in**: the beat number, as large as the score or video allows. Click lights the beat on its staff and counts in the status text.
- **Status line**: battery (only where the browser reports it) and click sound. It is read, never pressed. When the device pauses the sound, a banner in the dock says so.
- **Loop track**: glowing lime inside `[A — B]`, olive outside, 48 px to grab. Arrow keys move a bracket, with Ctrl the whole loop, and the playhead takes them too. The loop is kept with the song. On the score it is tinted lime, and a tap on the score moves the playhead without dropping it. Guitar Pro draws the drum part's notes per quarter-bar; YouTube gives no audio, so it gets a plain ruler, also when its drums were taken out; there a tap on A or B puts it at the current time, and B completes the loop. A tap elsewhere jumps, a drag scrubs, and a press held still inside the loop lights it up to be moved whole. A dragged bracket keeps its distance from the finger.
  - On timed tracks, A catches section starts and B catches ends within 12 px and holds through 16 px. The nearest valid border wins, found before own on ties. Carrying keeps the length and catches by either edge. Shift+Page Up and Shift+Page Down step between valid borders (plain Page Up and Page Down always reach the pedal).
  - During a drag the dot hides and a black time label floats above the thumb. A catch turns it lime with the section name, raises the bracket to 28 px (26 px fullscreen), and vibrates once for 8 ms where supported. After 900 ms it suggests pulling up.
  - Pull up 60 px or hold Shift for quarter speed in tenths without catching. Below 44 px the normal half-second steps resume. Bracket taps mark playback to a tenth and scrubbing stays free. Guitar Pro keeps bar steps.
- **Speed track**: one line from 50 to 150 % with one handle, a mark at every 5 % and numbers at 50, 75, 100, 125 and 150. 100 % stands in the middle with a tall mark, catches from 96 to 104 and is the reset. Lime runs from 100 to the handle. Slide the handle or tap anywhere, numbers included: it is heard while sliding and saved on letting go, and a touch the phone breaks off brings the old speed back. The handle keeps its distance from the finger; a finger that starts beside it and moves up or down scrolls the sheet. Arrows go one pad step, Page up and down to the next number, Home and End to the ends. A stored speed outside the line is shown and played as it is, with the handle at the end. If a phone refuses a step on a YouTube song, the track keeps the five numbers for that visit and says so. While the loop trainer runs, start and target are two brackets on the same line, which may cross, a white dot is the speed now, and their values stand where the pads were.
- **Quick speeds**: four equal buttons under the track, slowest left: the speeds played longest in all songs together, filled with 80, 70, 90 and 60 until there is history, and never 100. They are chosen when the sheet opens and stay in place until it closes. The speed playing lights its own button. They are off while the trainer sets the speed.
- **Sections**: one row each; tapping follows the shared section-choice rule (first tap loops it, second extends across the stretch, third starts again), saving a run suggests “Verse 1 to Chorus 1”, Edit unfolds name, linked exercise and delete. While a saved section loops, the song deck shows its best and the clean-pass button.
- **Staff**: amber notes over dim lines with large sticking letters below. A wedge plus a capital marks an accent. The live beat is brighter over a tinted column. The bar breaks between beats into whichever number of lines draws the notes largest; it never scrolls sideways. A silent beat shows a rest.
- **Click staff**: the bar as it sounds, on one line because the click has one voice. Values follow the beat unit, tuplets are numbered, a muted note is a rest, and every ghost is a smaller head in brackets. The beat being played is lit; a bar the gap trainer silences is dimmed. Tapping a note steps it through accent, normal, ghost and mute; this is where loudness is set. Notes spread out to fill the line (up to 1.8 times their own width), and the bar takes another line if that makes them wide enough to tap. When they are still narrower than 32 px, tapping a beat opens it large with its notes to tap, and the choice never changes while a beat is open (`click-layout.ts`). The open beat is marked along its bottom edge, the live beat along its top.
- **Sheet, segmented, stepper, check, number field**: `libs/ui/kit`. A sheet that would lose typed input closes with Cancel, others with Done. While one is open it holds the keyboard. Deleting asks first.

## Do's and Don'ts

### Do:

- Keep every target at 48 px or more, and Play at 64 px (56 px on a phone on its side; 72 px over a filled picture). One exception: notes on the Click staff may be 32 px wide, because the whole height of the line belongs to them and a wrong tap is undone by tapping on. Beats in the bar above an open beat may shrink to 24 px.
- Give the keyboard what it points at: Space presses a button reached by Tab or arrows, and is Play everywhere else.
- Turn lights on with no transition.
- Give every live number tabular figures.

### Don't:

- Don't show a number the device did not report, or call a drawing an audio waveform when there is no audio behind it.
- Don't animate glow, or use blur or glass.
- Don't outline controls in white or grey.
- Don't change an accent the drummer set in order to mute the click.
- Don't count streaks or punish a missed day.
