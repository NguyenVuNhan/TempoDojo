# Fullscreen by touch: design

**State:** answered by the owner on 31 December 2026; build it as on the page. Page to try: `assets/2026-12-31-fullscreen-touch.html`, picture: `assets/2026-12-31-fullscreen-touch.png`. Plan: `../plans/2026-12-31-fullscreen-touch.md`.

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
| YouTube, with its own sound | YouTube | **YouTube's own.** Our Play goes away here |
| Without drums (STEM), video showing | YouTube, silent | **Ours**, same place, same behaviour |
| Own recording | none | **Ours** |
| Drum sheet showing | notes | As today: Play on the right, a tap on a note jumps there. No double tap |

Why not YouTube's button for songs without drums: the sound there is ours. YouTube's button would stop the picture first and the sound half a second later, and its 10 s jump would be pulled back by the part that keeps picture and sound together.

A YouTube song that is not split has **no fullscreen on master today**. The first row therefore adds it.

## Behaviour

**Show and hide**
- A tap on an empty place shows everything at once. The next tap on an empty place hides everything at once. No waiting to see whether it is a double tap; YouTube does not wait either.
- With YouTube's button, a tap that would **hide** waits 250 ms, and is dropped if a pause, a play or a second tap comes; so pausing does not make the controls blink. Showing is at once. While the video has never played, a tap shows and does not hide.
- While playing, everything goes 3 s after the last touch. It fades in 220 ms and out 160 ms, and is then really gone.
- It does not go by itself while paused, while a finger holds the bar or a bracket, or while the section names, the list, a sheet or a keyboard focus is open. A tap hides it even while paused, as on YouTube.
- Count-in number and notices stay visible, as today.

**Double tap, ours**
- Left 35 % of the picture: back. Right 35 %: on. The middle does nothing special.
- Two taps within 300 ms: 10 s. Each further tap within 650 ms: 10 s more. The sign shows the sum: +10, +20, +30.
- The first tap has already shown or hidden the controls; the second one puts that back (YouTube's button: once the skip is noticed). So a skip never leaves the controls different.
- 10 s of the song, at any speed.
- **The loop stays on.** A skip that would leave it lands on A.
- **YouTube's own double tap** is judged by place, not by the size of the jump (near the start it is under 10 s). YouTube jumps twice, the second time about 0.6 s after the last tap. So after two or more taps that moved the video out of the loop it is in, A is asked for at once and again from 0.7 s to 2.5 s after the last tap while the place is outside; longer, up to 6 s, while the video buffers and its clock reports nothing new. A place chosen on our own bar is never corrected. A noticed skip puts the controls back as they were before the first tap, ignores the rest of that series of taps, and is read out.
- A skip during the count-in ends the count-in and plays from the new place. The click follows the song by itself.

**Play button, ours:** in the middle, 72 px, dark round ground, white sign. It shows and hides with the rest.

**With YouTube's button:** the gradients at top and bottom go. Settings, name and Loop stand between its title and its bottom row; our bar lies just above that row. None of our buttons lies on one of YouTube's. The bottom margin is 60 px everywhere, or 14 px plus the screen's inset if that is more. On a stage 370 px high or less, Loop stands to the right of All settings. With a mouse YouTube's frame keeps the movement to itself, so a 16 px strip at the left and right edge (middle 60 % of the height) brings the controls back.

**Keyboard and screen reader:** Space plays and pauses. J and L skip 10 s. Two buttons, "Back 10 seconds" and "Forward 10 seconds", exist for screen readers and show when reached by Tab. A skip is read out. Focus that came into YouTube with the Tab key is left there, so Tab can reach YouTube's button; taps are not noticed until it leaves. Other keys do not count.

## Section names as a dock

- **A short tap** on the name opens the list, as today.
- **Hold it for 0.3 s:** all names unfold out of it, down the left side. All of them always fit, so there is nothing to scroll.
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
