# Speed track and quick speeds

Status: approved by the owner on 31 December; build it as on the page. Being built.
Try it: `assets/2026-12-31-speed-track.html` ("the page"). Picture: `assets/2026-12-31-speed-track.png`. Plan: `../plans/2026-12-31-speed-track.md`.

> "Speed training shouldn't fixed to 8 values. I want to have a track to select the speed range from 0.5-1.5 the real speed + a quick select speed with 4 options based on the history we used with the app."

## What there is today

| Song | Speeds today | How |
|---|---|---|
| YouTube, and YouTube without drums (STEM) | 8 buttons, 25 to 200 % | YouTube's own list. STEM's sound could do more but follows the same list |
| Own recording | 25 to 200 %, steps of 1 | −5 −1 +1 +5 |
| Guitar Pro | 25 to 150 %, steps of 1 | the same pads, or tap the tempo |

- All of it is in the Speed sheet, also from fullscreen (All settings). Arrow up and down change it on the song screen.
- **Something already raises the speed step by step: the Loop trainer**, from a start to a target, every few passes. For YouTube it too knows only the 8 values. The Click screen has its own trainer in BPM; that one stays as it is.
- Each song remembers its last speed, each section its best clean speed. How long a speed was played is not kept anywhere.

**How I read the wish.** The track is one line from 50 to 150 % with one handle: how fast the song plays. "Speed training" and "range" may also mean from-to. That is the Loop trainer, so it gets the same line with two handles (question 3).

## What YouTube really does

Measured on 31 December in desktop Chrome, with normal and with phone settings, on two videos, video time against the clock.

| Asked | YouTube says | Really played |
|---|---|---|
| 0.83 | 0.80 | 0.800 |
| 0.87 | 0.85 | 0.850 |
| 0.95 | 0.95 | 0.950 |
| 1.02 | 1.00 | 1.000 |
| 1.33 | 1.30 | 1.300 |

- It lists 8 speeds but **plays every step of 5 %**. All 21 steps from 50 to 150 % work. Anything between is rounded **down**, and it says so honestly, within 6 ms.
- Changing 13 times in 2 seconds while playing neither stopped nor stalled it. The speed stays after a jump and can be set while paused.
- **Not promised.** YouTube's documentation speaks only of the listed speeds, says a change is not guaranteed, and tells apps to trust its message about the new speed. It says nothing about phones. So a real phone has to be tried: the page shows asked, said and measured.

**So:** songs with a YouTube picture go in steps of 5 %. The app shows what YouTube says it plays, never what was asked. If a phone refuses a step, the track keeps only 50, 75, 100, 125 and 150 % for that visit and says so.

STEM songs also go by 5: at 83 % sound and 80 % picture the picture would have to jump every few seconds.

**Our own sound** was measured with a test tone and drum hits at 50 to 150 %: pitch, loudness and timing stay right. The attack of a hit gets softer: 3 ms at 100 %, 8 ms at 150 %, 20 ms at 50 %. That is measured, not listened to; the owner's ears decide.

## The track

- One line, 50 to 150 %. The finger goes in steps of 5 % on every song. Marks at each step, numbers at 50, 75, 100, 125, 150.
- **100 % is easy:** it is in the middle, has a tall mark and catches from 96 to 104. Tapping it, or its number, is the reset. There is no separate reset button.
- The lime part runs from 100 to the handle, so slower and faster are seen at once.
- Slide the handle, or tap anywhere, numbers included. The handle keeps its distance from the finger. A finger that starts beside it and moves up or down scrolls the sheet and changes nothing.
- **You hear it while sliding,** at every step. It is saved on letting go. If the phone breaks off the touch, the old speed comes back.
- Above it, where the hand does not cover it: the speed large, and the BPM if known, between two pads: −1 and +1, on YouTube −5 and +5. These replace the four pads and the 8 buttons.
- Keys: on the handle, arrows go one pad step, Page up and down go to the next number, Home and End to the ends. On the song screen, up and down go one pad step.
- A count-in that is running takes the new speed. The click follows the song as today.

The app's volume slider gives the look. It cannot be used itself: it has no catch at 100, no two handles, and starts on every touch.

**Old speeds.** A song left at 25, 175 or 200 % still opens and plays at that speed and shows it, with the handle at the end of the line. The first change brings it inside 50 to 150. Below 50 and above 150 can then no longer be chosen; that follows from the owner's words. Best speeds of sections are never changed.

## The four quick speeds

Under the track: four equal buttons, slowest left.

1. **What counts:** the same speed for 10 seconds of music. Pausing does not start it again, changing the speed does. Not counted: 100 %, speeds the Loop trainer sets, trying out in "correct by ear", and the Click and Drill screens.
2. **Rounded to 5 %,** so 83 and 87 are both 85, there are no near-doubles, and each button works on every song.
3. **Which four:** the four played longest, in **all songs together**. Time loses half its weight in 14 days, so old habits fade.
4. **Not enough yet:** filled up with 80, 70, 90, 60, in that order. A new user sees 60, 70, 80, 90. A new song shows the same four as every other song.
5. **They stay put:** chosen when the sheet opens, unchanged until it closes. The speed playing now lights its own button and never gets a second one.
6. **100 % is not one of them.** It has the middle of the track, so all four are free for history.
7. While the trainer sets the speed they are off, like the pads.
8. Kept on this device, works offline, **not in the backup:** it grows back within a few sessions. Restoring a backup leaves it alone.

## The Loop trainer

While it runs with Loop on, the track shows start and target as the brackets known from the loop line, and a white dot for the speed now. The two values stand where the pads were. Brackets may cross; then it trains downwards. Step and passes stay below; on YouTube the step is a multiple of 5. With Loop off the song is yours: one handle, as today, and the hint to turn on Loop.

## The owner's answers

On 31 December the owner said yes to all recommendations: the four remember all songs together, 100 % is not one of them, and start and target are two brackets on the same track. Build it as on the page. The questions as asked:

1. **What do the four buttons remember?** (a) *All songs together*: the same buttons everywhere. (b) *This song first*, then the others: fits hard and easy songs, but the buttons differ per song. **I recommend (a).** Both can be tried on the page, under Trial.
2. **Is 100 % one of the four?** (a) *No*, it has its place in the middle of the track. (b) *Yes, always*, leaving three for history. **I recommend (a).**
3. **Loop trainer:** (a) *start and target on the same track*, two brackets. (b) *Keep the number fields*, only with more speeds. **I recommend (a).**

## Checked

In real Chrome at 390 x 844 and 667 x 375 with touch, and 1280 x 720 with a mouse: slide, tap, scroll over it, pads, keys, the 10 seconds, trainer up and down, the YouTube video. Every target is 48 px or more, and track and buttons fit without scrolling. Not tried: a real phone, an iPhone, YouTube advertisements.
