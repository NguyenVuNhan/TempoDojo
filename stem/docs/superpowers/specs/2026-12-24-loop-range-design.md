# Choosing a loop: design

**Status:** approved by the owner on 2026-12-24.

**[Owner]** marks what the owner asked for or approved. **[Call]** marks a choice made for them, which they can overrule.

This changes the player screens of the [first design](2026-12-23-stem-practice-player-design.md). Where the two differ, follow this one.

## Why

The owner practises like this: open a song, select the hard part, slow it down, play along. Two things slowed them down: a wrong click, and a loop that is hard to select. The click is now right on the song that troubled it most, so this update is about the loop.

What is wrong with selecting today:

- A loop can't be adjusted. If one end is off, the whole range must be dragged again.
- Both ends jump to the nearest detected beat, so a wrong beat puts the loop in the wrong place, with no way around it.
- With a whole song on a phone screen, one pixel is almost a second.
- Nothing plays while selecting, so it can't be judged by ear.

## Goals

1. After an end is adjusted, the sound jumps there, so the owner can confirm it by ear. **[Owner]**
2. Selecting feels like Adobe Audition. **[Owner]**
3. Everyday actions are icons, not words. **[Owner]**
4. It works by touch on iPhone, iPad and Android as well as by mouse. **[Owner]** for the devices.

## Not included

- Changes to beat detection or new click-fixing tools, such as moving the first beat of the bar. **[Call]**, told to the owner.
- Downloading parts, soloing several parts, count-in, named sections, gradual speed-up, key change. They were discussed as later updates and are not decided.
- The rest of Audition: editing, effects, spectral view, sound while dragging the playhead. **[Call]**

## What would make it a failure

- Letting go of an end plays anything other than that spot.
- A slip of the finger loses a carefully set loop for good.
- The ends are hard to grab on a phone.
- A loop placed off the beat stumbles or leaves a gap when it repeats.

## The mockup

[`docs/superpowers/mockups/loop-range.html`](../mockups/loop-range.html) opens in any browser and makes its own sound. The owner tried the version before it and said "this feels right", then asked for more icons; this version adds them. It is the reference for layout and feel. It shows only the loop controls, not the parts, speed or click. It is throwaway code, so don't build from it. Where it differs from this document, follow the document.

## Selecting

| Action | Result |
|---|---|
| Drag across the waveform | Selects a new range and turns the loop on. It replaces the old range. **[Owner]** |
| Drag an end | Moves that end only. **[Owner]** |
| Shift+click | Moves the nearer end to that spot. **[Owner]** |
| Click or tap | Moves the playhead. The range stays, and so does the loop's on/off setting. **[Owner]** |
| Undo | Puts the previous range back. **[Owner]** |

- A press counts as a drag after 8 pixels, so a shaky tap doesn't select. **[Call]**
- Dragging past the edge of the view scrolls it. Otherwise the view stays still during a drag, even while the song plays. **[Call]**
- A new range leaves the zoom alone, as in Audition. **[Call]**
- The shortest range is one beat with snapping on, and 0.2 seconds with it off. **[Call]**
- An end can't be dragged past the other end. **[Call]**
- The ends are at least 44 pixels wide to touch wherever touch is used, including an iPad showing the larger layout. If the range is so short on screen that they overlap, a touch takes the nearer end. **[Call]**
- On the larger layout, the ends run down through every part's row, and a drag on any row does the same thing. **[Call]**

### Hearing it

When an end is let go, moved with an arrow, or typed in: **[Owner]** for dragging, **[Call]** for the others

- **Start:** plays from the start of the range.
- **End:** plays the last 2 seconds of the range, then goes back to the start, so the join is heard too. A range shorter than 2 seconds plays from its start.

This also applies when:

- a new range has been dragged out: it plays from the start.
- the song was paused: it starts playing. It keeps looping afterwards, so practice can begin at once.
- the loop was off: it turns on.

The 2 seconds are song time, so at half speed they last 4 seconds. **[Call]**

If the song was already playing, it carries on with the old range until the end is let go. **[Call]** If the audio for that spot isn't loaded yet, the usual "Loading" shows and it plays when ready. A short line of text says what is being played, and screen readers read it out.

### Setting the ends while listening

**Start here** and **End here** put an end at the playhead. **[Owner]**

- With no range yet, Start here makes a range from there to the end of the song, and End here makes one from the beginning. **[Call]**
- A start set after the old end moves the end to the end of the song. An end set before the old start moves the start to the beginning. **[Call]**
- Start here doesn't interrupt the music. End here plays the last 2 seconds and loops back if the song is playing. If it is paused, neither starts it. **[Call]**

### Snapping

A **Snap to beats** button. **[Owner]**

- On, which is the default: ends land on the nearest beat, and the arrows move an end one beat.
- Off: ends stay exactly where they are put, and the arrows move an end by a hundredth of a second.
- Turning it on doesn't move an existing range. **[Call]**
- Typed times are kept as typed only when it is off. **[Call]**
- The choice is remembered on the device, for all songs. **[Call]**
- If a song has no beats, it behaves as if off. **[Call]**

### Exact times

**Start**, **End** and **Length** are shown to a hundredth of a second and can be typed over. **[Owner]** Changing the length moves the end. They accept `1:23.45` or `83.45`. Pressing Enter plays the result. Leaving the field only saves it, so that a click on the play button starts the song instead of stopping it. Anything else puts the old value back. A time out of reach becomes the nearest one allowed. **[Call]**

## Moving around

- A strip at the top shows the whole song, the range, and the part in view. Drag it to move, or drag its ends to zoom. **[Owner]** The phone's present strip becomes this one, and the larger layout gains it.
- The mouse wheel zooms around the pointer, over the waveform, ruler or strip. Shift+wheel scrolls. On a trackpad, pinching zooms and moving sideways scrolls. **[Owner]** for the wheel, **[Call]** for the trackpad.
- Two fingers zoom and move the view. If a second finger lands during a drag, the drag is dropped and the old range stays.
- Dragging along the time ruler moves the playhead. The music is silent during the drag and goes on from there if it was playing. The phone gains the ruler too.
- The view can be zoomed in to 2 seconds. Today's limit is 6. **[Call]**
- The view follows the playhead as it does now.

## Playing

- Play starts from the playhead, wherever it is. If the playhead is before the end of a loop that is on, playback enters the loop and stays in it. If it is after the end, it plays on to the end of the song. **[Call]** This differs from the mockup, where Play jumps back to the loop.
- Turning the loop on with the playhead outside it moves the playhead to the start, as now.
- A song still opens at the start of its loop if the loop is on.
- Clicking outside the loop no longer turns it off. This replaces a rule in the first design.
- **Back 5 seconds** is unchanged.

## Undo

One undo for everything: changes to the range and fixes to the click, newest first. The present undo button moves from the click-fixing row to the main controls, and the phone gains it. **[Call]**

- One drag, however long, is one step. So is one arrow press, typed time, Start here or End here.
- Turning the loop on or off, volumes and speed are not included.
- Undo doesn't start or stop the music.
- The steps last until the song is closed, as now.

## Keys

For any device with a keyboard. They do nothing while typing in a field. **[Owner]** for the set in the mockup.

| Key | Action |
|---|---|
| Space | Play or pause |
| I, O | Start here, End here |
| L | Loop on or off |
| = and - | Zoom in and out around the playhead |
| Home | To the start of the loop if it is on, otherwise the start of the song |
| Ctrl+Z, or Cmd+Z | Undo |

I and O follow Audition as we remember it; its help pages couldn't be opened to check. L is our own choice. **T** still marks beats during Tap along.

## Icons

Icons for: play and pause, back 5 seconds, loop, click, snap (a magnet), undo, zoom in, zoom out, zoom to loop, whole song, one step earlier, one step later, Start here, End here. **[Owner]** for more icons, **[Call]** for the list. "Zoom to loop" and "Whole song" were words until now.

Words stay for the field names Start, End and Length, and for the click fixes: Half, Double, Earlier, Later, Tap along, Even out, Reset. **[Call]** An icon would leave those unclear.

Every icon has a label for screen readers, and a tooltip with its key where there is a mouse. Buttons that are on or off show it by colour and tell screen readers. Touch targets are at least 44 pixels.

On the phone, play, back 5 seconds, loop, click and speed stay in the bar at the bottom. The other controls sit under the waveform, above the parts. **[Call]**

## Effect on the click fixes

Half, Double, Earlier, Later, Tap along and Even out still work on the selected range, using its exact ends. With snapping off, Even out can therefore lay an even count between two points the owner chose by ear, even where every detected beat is wrong. **[Call]**

Changing the range during Tap along stops it and discards the taps. **[Call]**

## What stays the same

- The range is saved per person and song in the same form, so the NAS service, the worker and existing songs need no change.
- One clock for all parts and the click, and loops that repeat without a gap.

## Check first

- **iPhone sound after a drag.** Safari only allows sound that starts from certain touches, and letting go of a drag may not be one before the first press of Play. Try it on a real iPhone. If it refuses, the range is still set, and a line says to press Play.
- **Very short loops.** The player has only been used with loops a beat or longer. Check that 0.2 seconds repeats cleanly, with the playhead in the right place, at 50% and 100% speed.

The [sound test](2026-12-24-nas-and-worker-design.md) on iPhone and iPad is still to be done and comes before relying on any of this there.

## Left to the builder

- How the code is divided, and whether the two layouts share one waveform area.
- Exact spacing, and the drawing of the icons, in the style of the present ones.

## Done when

- On a PC, in "Welcome to the Black Parade": a range is dragged, each end is adjusted, and each time the sound jumps to that spot.
- The same by touch on an iPhone and an iPad, without zooming the page by accident or missing an end.
- With snapping off, a range placed between beats keeps its exact ends after the song is closed and opened again.
- A range replaced by accident comes back with one press of Undo.
- A range is set with only I and O while the song plays.
- The existing tests pass, apart from those that check rules this document changes.
