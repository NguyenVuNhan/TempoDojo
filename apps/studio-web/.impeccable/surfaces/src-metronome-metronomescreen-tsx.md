---
version: 1
slug: "src-metronome-metronomescreen-tsx"
primary_target: "src/metronome/MetronomeScreen.tsx"
related_targets: ["src/ladder/ExerciseScreen.tsx", "src/songs/GpPlayerScreen.tsx", "src/songs/YoutubePlayerScreen.tsx"]
---

Scope: the whole studio-web app, led by the three playing screens (Click, Drill, Song). Mode: Operate.
Audience and job: a home e-kit drummer at the throne, device on a stand, sticks in hand, dim room; read tempo and beat at a glance, start/stop, tap, loop.
Constraints: Web Audio scheduling, state and practice rules untouched; hit targets >= 48 px (transport >= 56 px); never colour-only state; Android Chrome + iPad Safari.

## Direction contract

THESIS: A stage monitor for one player: the tempo is the screen, everything else is a strip around it. It refuses the settings-panel metronome made of cards.

OWN-WORLD: OLED black #000, charcoal #0D0D0D deck, 1 px #262626 hairlines, phosphor amber #FFB000 for metronome and rudiment state, acid lime #C8FF00 for song tracks, loop brackets and the edge flash. One face: Martian Mono at its condensed width, tabular figures. No shadows, gradients, blur or nested cards.

STORY: The drummer sees tempo and beat without looking straight at the screen, taps a new tempo with a stick, and loops a hard passage by dragging two brackets.

FIRST VIEWPORT: Top strip (56 px): audio lock, click sound, mode pills CLICK / DRILL / SONG. Hero (~40 %): BPM edge to edge; under it the time signature between -5 -1 and +1 +5; then the beat pills. Deck (~35 %): context for the mode. Dock (~20 %): full-width TAP TEMPO over PLAY and MUTE CLICK.

FORM: Stage-Monitor HUD. seed: none (pinned) "Redesign the app UI into a Stage-Monitor HUD aesthetic in Operate mode"

SIGNATURE: The peripheral beat frame: the viewport edge flashes lime on beat 1, by opacity only.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Adaptations (cited, product truth):
- Today (practice log) is not one of the three modes; it stays as an icon tab beside them.
- No imported song exposes audio samples. Guitar Pro draws its track from the notes in each quarter of a bar; YouTube gets a plain time ruler. Neither is labelled an audio waveform.
- Song mode gives the hero zone to the score or video, because that is what the player reads; BPM moves to the head strip.
