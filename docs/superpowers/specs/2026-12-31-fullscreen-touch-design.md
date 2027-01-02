# Fullscreen by touch: design

**State:** answered by the owner on 31 December 2026, and corrected by answers on 1 January 2027 (see the end); those come first where they differ from the page. Page to try: `assets/2026-12-31-fullscreen-touch.html`, picture: `assets/2026-12-31-fullscreen-touch.png`. Plan: `../plans/2026-12-31-fullscreen-touch.md`.

The owner's words, 31 December 2026:

> Improve full screen mode:
> - When video are embedded with youtube, reuse their play button and the tab right/left to fast forward/backward.
> - Mirror the behavior of youtube, hide all controller after few seconds of inactive or touch empty space on the screen the second time
> - Add Fisheye/Dock Magnification for verse selection. This should be trigger when I press and hold the text. Use impeccable to animation this

Wishes from before that still hold: one progress bar, ours, with chapters and loop. YouTube's bar stays hidden. Controls go away completely.

## What YouTube gives us

Tried on 31 December in real Chrome with touch (844 x 390, Android profile), a real embedded video, `controls=0` and `controls=1`.

| | `controls=0` (as today) | `controls=1` |
|---|---|---|
| Its play/pause button in the middle | yes | yes |
| Its double tap, 10 s, three taps 20 s | yes | yes |
| Its progress bar, time, sound, settings | **no** | yes |
| Title at the top; share, More videos and logo at the bottom | yes, with its button | yes |

- So **its real button and its real double tap can be used without its bar.** Today our own layer takes the first touch, and our Play stands on the right.
- It shows its button at once on a tap, hides it on the next tap (also while paused) or after 3.5 to 4.5 s of playing. A tap on the middle shows first; the next one pauses.
- Title, share, More videos and logo cannot be switched off while its button shows. A tap on them opens YouTube.
- Holding the picture plays at 2x until the finger lifts. We cannot switch that off.
- With a mouse, one click plays or pauses.
- **YouTube does not tell us about taps.** A tap does move the focus into its frame; we see that, take the focus back, and count one tap. We learn *when*, not *where*. This worked for every tap in Chrome and in WebKit on a computer. **A real iPhone is not tried yet**; that is what the test page is for.

**The rules** ([minimum functionality](https://developers.google.com/youtube/terms/required-minimum-functionality), [developer policies](https://developers.google.com/youtube/terms/developer-policies)): nothing may lie in front of any part of the player, and its name and links may not be covered. Read strictly, today's fullscreen already breaks the first rule, because our buttons lie over the picture. Its real button makes this better: no layer of ours takes the touches, and our buttons move off its title and its bottom row. A layer of ours over the whole picture makes it worse, because YouTube then gets no touch at all. The controls=0 setting itself is allowed.

## The answer, by kind of song

| Song | Picture | Button and double tap |
|---|---|---|
| YouTube, with its own sound | YouTube | **Ours** (since 1 January 2027; before, YouTube’s own) |
| Without drums (STEM), video showing | YouTube, silent | **Ours** |
| Own recording | none | **Ours** |
| Drum sheet showing | notes | Play on the right, a tap on a note jumps there. No double tap |

A YouTube song that is not split has **no fullscreen on master today**. The first row therefore adds it.

## Behaviour

**Show and hide**
- A tap on an empty place shows everything at once. The next tap on an empty place hides everything at once. No waiting to see whether it is a double tap; YouTube does not wait either.
- A tap YouTube gets itself, in the top or bottom strip or before our layer is there, shows the controls and never hides them.
- While playing, everything goes 3 s after the last touch. It fades in 220 ms and out 160 ms, and is then really gone.
- It does not go by itself while paused, while a finger holds the bar or a bracket, or while the section names, the list, a sheet or a keyboard focus is open. A tap hides it even while paused, as on YouTube.
- Count-in number and notices stay visible, as today.

**Double tap, ours**
- Left 35 % of the picture: back. Right 35 %: on. The middle does nothing special.
- Two taps within 300 ms: 10 s. Each further tap within 650 ms: 10 s more. The sign shows the sum: +10, +20, +30.
- The first tap has already shown or hidden the controls; the second one puts that back (YouTube’s own double tap: once the skip is noticed). So a skip never leaves the controls different.
- 10 s of the song, at any speed.
- **The loop stays on.** A skip that would leave it lands on A.
- **YouTube's own double tap** is judged by place, not by the size of the jump (near the start it is under 10 s). YouTube jumps twice, the second time about 0.6 s after the last tap. So after two or more taps that moved the video out of the loop it is in, A is asked for at once and again from 0.7 s to 2.5 s after the last tap while the place is outside; longer, up to 6 s, while the video buffers and its clock reports nothing new. A place chosen on our own bar is never corrected. A noticed skip puts the controls back as they were before the first tap, ignores the rest of that series of taps, and is read out.
- A skip during the count-in ends the count-in and plays from the new place. The click follows the song by itself.

**Play button, ours:** in the middle, 72 px, dark round ground, white sign. It shows and hides with the rest.

**The bar** follows the production line and the embedded mobile player’s spacing. The line sits 38 px above the safe bottom edge, with 26 px at either end. It is 2 px thick, white where played, 38% white ahead, with 4 px gaps at chapter boundaries, a 12 px lime dot and 14 px brackets. The bar takes the bottom 44 px. The 48 px row immediately above it puts the elapsed and total time, current section, Loop and its words, Drums or Click when present, and Exit 30 px above the line. The section editor takes the place of the time and name when docked.

**On the drum sheet** notes end above the 92 px group. Top buttons stay 14 px down. Split songs have our layer and Play from the start because only our Play can start their sound.

**A loop** is made as on the normal page: both brackets show from the start, paler until set; tap one to put it where the song is, or drag it; B starts the loop. Beside Loop stand “Tap or drag A to loop”, then “A 0:25” with “Now tap or drag B”, then “A 0:25 · B 0:33”, with × (“Remove loop”). The times move along while a bracket is dragged. During a count-in × does what the page’s does. The label above a dragged bracket does not show.

**Over a YouTube picture** the controls leave the video at full size. The tap layer leaves 60 px at the top and bottom for YouTube. While shown, our controls cross its links on a dark gradient. Once hidden they take no touches there. A tap reaching YouTube shows the controls. For 300 ms after they reappear a second touch cannot seek or set a bracket. With YouTube sound, until the song clock moves or when it stands for 1 s during playback, the tap layer, Play and bottom group step aside. Exit moves to the upper right.

YouTube can show its links 12–60 px up for about four seconds after a start, jump or loop pass, during buffering and at the end. The bottom gradient fades with our controls.

**Keyboard and screen reader:** Space plays and pauses. J and L skip 10 s. Two buttons, "Back 10 seconds" and "Forward 10 seconds", exist for screen readers and show when reached by Tab. A skip is read out. Focus that came into YouTube with the Tab key is left there, so Tab can reach YouTube's button; taps are not noticed until it leaves. Other keys do not count.

## Section names as a dock

- **A short tap** on the name opens the list, as today.
- **Hold it for 0.3 s:** all names unfold out of it, down the left side. The other buttons and time step aside and the names fit above the rail without scrolling.
- **Slide:** the name at the finger grows to full size and turns lime, its neighbours less and less. Names move to the right of the thumb so it does not cover them. The start time stands beside the name, and that chapter lights up on the bar. Android gives a tiny buzz for each name; iPhones cannot.
- **Let go:** that section is chosen, the same as in the list: it jumps there and loops. The name slides back to its place.
- **Slide away to the right** (150 px or more): the names go pale and "Let go: nothing changes" shows. Slide back to go on. Letting go without having moved also changes nothing.
- It starts only on the name, and the finger then belongs to it. So it cannot meet the bar, the brackets or a scroll.

**Motion.** One idea: the names come out of the name and go back into it.
- The finger chooses by where the names stand *at rest*, so a name never runs away from it.
- Swelling pushes the others outwards. That room is kept free beforehand, so nothing leaves the screen. With very many sections, even the name under the finger gets a little smaller so they all fit.
- Only `transform` and `opacity` change, in one loop per picture. The swell follows the finger with a 32 ms lag; there is no bounce.
- Measured on the computer with 7 to 26 sections: 16.7 ms per picture, 95 % within 16.8 ms. On a phone, All settings on the test page shows the slowest one.
- Far from the finger, very many names (26 on a 375 px high phone) are about 10 px small. That is under the 12 px of `DESIGN.md`; they are only read once they grow. Up to about 22 names stay at 12 px or more.
- **Reduced motion:** no unfolding and no gliding. The chosen name is simply large.

## Tried

Real Chrome with touch at 844 x 390, 667 x 375, 390 x 844 (upright, picture turned) and 1280 x 720, with 7, 12, 18 and 26 sections, and once with reduced motion: 95 checks, none failed. Not tried: a real phone.

## Together with own audio files

`feat/own-audio-files` makes `drums` and `onDrums` optional in `FillBar`, adds a Click switch, one CSS rule, and `AudioPlayerScreen`, which uses `FillBar`, `FillSections` and `LoopTrack`. This work changes the same places. **Own audio files goes in first; this starts from it.** Then own recordings get the middle button, double tap and dock from the shared `FillBar` for free. Its CSS rule `.fill-btn--play + .fill-btn--exit` must go, because Play no longer stands on the right.

## The owner's answers, 31 December 2026

1. **Whose button?** YouTube's own for YouTube songs, ours for the rest.
2. **A double tap that would leave the loop** keeps the loop on and goes to A.
3. **Letting go of a section name** jumps there and loops it.

Build it as on the page.

## The owner’s answers, 1 January 2027

1. **After the Android trial**, keep the production bar and group the buttons as in YouTube. This replaces the earlier lowest-edge choice. Chrome with touch at 827×382, 915×412 and 390×844 put the embedded controller 74 px up with its time and Exit 30 px higher. We use the same separation at production’s 38 px height. The native phone app was not measured. The owner accepted that controls over the picture can conflict with YouTube’s rules.
2. **Setting a loop in fullscreen:** “Same as in normal screen”.

## After the second Android trial, 1 January 2027

> The fullscreen: - Missing the mute/unmute drums track, and the verse selection. - The menu should go back to top left corner - Make the repeat setting more compact.

**Why Drums and the sections were missing.** The live app has fullscreen only for songs split by STEM, so Drums was always there. This work added fullscreen for every YouTube song. The trial copy had no STEM: the song was not split and had no sections, so there was nothing to switch or choose, and nothing said so. For a split song with sections nothing was lost, but the plain name did not look like a button and the drum sign showed its state by colour and a dot only.

**What it became**
1. Drums carries its word: outlined with a stroke through the sign while off, solid lime while on. The section name has a frame and an arrow. A short tap opens the list, holding still unfolds the names. A song without sections shows “Add section”, which opens the Sections sheet of the normal page. A song that is not split shows no Drums, as on the normal page, and All settings says why.
2. All settings is back in the corner, 14 px down and 16 px in, on a dark round ground. The view switch went to its corner too. Exit stays; before the start and during a standstill it is where it was, 60 px down.
3. Loop is one button with its times in it, and × beside it. The hint is “Tap [ then ]”.

**From the critique:** Loop sets the start and the end as well while there is no loop; Undo for 6 s; words for a loop that is too short; 16 px type; the speed beside the menu when it is not 100 %; no grey shade at the sides of the picture; a second tap cannot choose in a list that just opened; long names on two lines.
