# STEM, the practice player

> **Before TempoDojo is sold, shows adverts or charges for codes, ADTOF and its drum sheet drafts must go, and SongFormer must go or MuQ needs a licence. This also goes for anything
> trained from it.** See [LICENCES.md](LICENCES.md).

The service behind TempoDojo's songs without drums, and its own web app. It came from a separate project and keeps its own tools:
run everything on this page from this folder, `stem`.

Splits songs into vocals, drums, bass, guitar, piano and other, then lets you mute the parts you play, loop and slow down the
hard bits, and practise with a click that follows the song. The web app here is for the owner; other people use TempoDojo with a code.

It has two halves:

- **The NAS service** (`server/stemapp/nas`) keeps the songs and accounts and serves the app. It needs no graphics card.
- **The PC worker** (`server/stemapp/worker`) splits songs and finds beats on an NVIDIA graphics card. It asks the NAS for work, so
  songs that are ready keep playing when the PC is off.

## Trying it on one PC

You need Windows, an NVIDIA graphics card, [uv](https://docs.astral.sh/uv/), [Node.js](https://nodejs.org) and
[PowerShell 7](https://learn.microsoft.com/powershell/).

```powershell
.\start.ps1
```

It opens at http://localhost:8430. The set-up code is in the window. Everything is kept in `E:\practice-player-preview`; use
`-Data` for another folder. `-OldLibrary E:\stem-ai-library` brings in the songs of the older single-PC version, without changing them.

## Adding songs

Drop audio or MP4 files on the list, or use **Add song**. For a YouTube video, copy its link and paste it: on a PC press Ctrl+V on the song
list, on a phone tap the link button first. The PC does the downloading, so the song waits if the PC is off. Songs from a video keep the
picture, which plays along with the parts.

A song that is already there isn't split twice. The same file or link gives you the song you have. The same recording from somewhere
else is recognised by its sound, and says which song it is; **Split anyway** is there for when that's wrong. A version without the drums,
at another speed or from a concert counts as a different song.

The PC fetches the downloader ([yt-dlp](https://github.com/yt-dlp/yt-dlp)) by itself and looks for a new version every day, because
YouTube changes often. When a download still fails, try again a day later or add a file. If YouTube insists on a sign-in, the worker can
use a cookies.txt that you exported yourself: put its path in `STEMAPP_YTDLP_COOKIES`. YouTube's terms don't allow downloading unless
YouTube or the rights holder permits it; that is for whoever runs the app to judge.

## Practising a hard part

Drag across the part you want to repeat. It starts playing, and goes round until you turn the loop off.

- **Adjust it:** drag either end. When you let go, you hear that spot. Shift+click moves the nearer end, the arrows move it one beat,
  and you can type an exact time (Enter plays it).
- **Set it by ear:** press **I** where it should start and **O** where it should end, while the song plays.
- **Snap to beats** (the magnet) keeps the ends on beats. Turn it off to put them anywhere.
- **Move around:** the mouse wheel zooms where you point and Shift+wheel scrolls. Drag the strip at the top, or its ends. On a phone or
  tablet, use two fingers. Drag along the times to move the playhead.
- **Keys:** Space plays and pauses, **L** turns the loop on and off, **=** and **-** zoom, Home goes back to the start of the loop, and
  Ctrl+Z undoes the last change to the loop or the click.

## Setting it up for real

Both halves run in Docker: [deploy/nas](deploy/nas/compose.yaml) on the NAS and [deploy/pc](deploy/pc/compose.yaml) on the PC.
See [docs/setup-nas.md](docs/setup-nas.md), and [docs/deployment.md](docs/deployment.md) for updates that install themselves.
Only the owner signs in, from the home network. Everyone else gets a code from the owner under **People**, for up to 5 devices, and only
ever sees their own songs.

## Tests

```powershell
uv sync --extra worker
uv run pytest
npm --prefix web test
npm --prefix web run build; npm --prefix web run e2e
```

The browser tests run the real NAS service and worker in Chrome, with a stand-in for the AI.

GitHub runs all but the AI tests for every change, and publishes from `master` what the NAS and the PC install.
`uv run pytest deploy/tests` tests the updates; it needs Docker.

## Credits

Splitting: BS-Roformer SW, through [audio-separator](https://github.com/nomadkaraoke/python-audio-separator).
Beats: [Beat This!](https://github.com/CPJKU/beat_this). Slowing down:
[Signalsmith Stretch](https://signalsmith-audio.co.uk/code/stretch/) (MIT).
Sections: [SongFormer](https://github.com/ASLP-lab/SongFormer) by ASLP-lab (CC BY 4.0), with MuQ and MusicFM, compared with
[All-in-one](https://github.com/mir-aidj/all-in-one) by Taejun Kim.
Drum sheet drafts: [ADTOF](https://github.com/MZehren/ADTOF) by M. Zehren, M. Alunno and P. Bientinesi (CC BY-NC-SA 4.0). See [LICENCES.md](LICENCES.md).
