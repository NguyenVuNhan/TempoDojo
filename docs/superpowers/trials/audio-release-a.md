# Release A checks: own audio files

Checked on a PC on 1 Jan 2027, in Chrome with a touch screen and phone sizes. No real phone and no Safari yet.

## Passed

- Whole web check: lint, typecheck, 1849 tests, production build.
- Real files: 30 freely licensed MP3s and 9 PCM WAVs were all accepted. None was refused. The MP3s cover MPEG 1, 2 and 2.5, mono and stereo, 16 to 320 kbit/s, with and without Xing or Info headers, several LAME versions, Lavf and files with no encoder name. The WAVs are 16 and 24 bit, mono and stereo.
- Seeking: on 23 of those files (up to 9 MB and 400 s), 40 jumps each gave the same sound as reading from the start.
- Update from the live app: songs, sheet, sections, scores, PDFs, presets and practice log stayed. Only the last open tab changed. A backup made by the live app restores in the new one.
- An own song stored before an app update still plays offline after it.
- At 390×844, 320×568 and 844×390: add a file, play, loop, set the beat, speed, click, fill screen, copy practice from YouTube, backup, restore on a fresh device, offline play, keyboard, a frozen and resumed page. No request to STEM.
- A score and a PDF open offline.
- A browser without `TransformStream` opens the app and says that it cannot make backups.
- The start file is smaller than the live one (646 kB against 711 kB). The offline cache grows by 0.1 MB, to 9.8 MB.

## Not checked

- Real iPhone and Android, Safari, a real share or save dialog, a screen reader.
- The step 1 matrix on real devices (memory, first sound, loop gaps, click timing by ear).
- What happens on a really full device.
- Backups over 4 GB (step 8c).
- By ear whether copied practice lines up with two real recordings.
- WAVs in other encodings (8 bit, 32 bit float, compressed).

## Try on iPhone and Android

Do all steps on both phones unless a step says otherwise. Keep your original files.

1. Open the trial link, add an MP3 from your files and play it.
2. Close the browser completely, open it again and play the song.
3. Turn on flight mode, open the app again and play the song.
4. Restart the phone and play the song.
5. Set the beat, make a loop, turn on the click and count in.
6. iPhone: with loop and click on, listen at 100, 75 and 50% speed for two minutes each. Note any crackle or gap.
7. Use fill screen, then switch to another app or lock the phone while it plays, and come back.
8. Copy practice from one of your YouTube songs and check by ear that the loop starts in the right place.
9. Make a backup with songs, save it to Files or Downloads, remove one audio song, restore the backup and play the song.
10. If a phone is nearly full, add a large file and write down what the app says.
