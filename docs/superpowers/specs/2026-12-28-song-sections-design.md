# STEM finds the sections of a song

**Design of 2026-12-28.** Plan: `../plans/2026-12-28-song-sections.md`. Picture: `assets/2026-12-28-song-sections.png`.
Test results this builds on: branch `test/section-finding`, `stem/docs/experiments/2026-12-28-sections/`.

## What the owner gets

A song from STEM shows its parts: Intro, Verse 1, Chorus 1 and so on, with marks where the drums change and where a fill leads into a new part.
All of that is behind `Sections` in Song options. Tapping a part there loops it. Whoever hears a mistake corrects it on the phone, and says when a song is right. STEM keeps the corrections. They
show which of the two models works best, and can train one later.

## Decided by the owner

- Two models run. **C (SongFormer)** is what people see. **A (all-in-one-infer)** only runs to be compared.
- Drum marks: changes of pattern, and fills only just before a new part.
- A model never changes sections that people made themselves.
- Songs that are already in STEM get sections too, one by one, when the PC has nothing else to do.
- Everything one does with the parts is behind the `Sections` button that exists today. No new button on the page or in the bar.
- A corrected song is seen only by the person who corrected it. Nobody notices that others have the same song.
- Everybody's corrections count in the comparison.
- Fullscreen shows grey words: this part and the next.
- Corrections stay when a song is deleted from STEM, without the sound. They still count, and the sound could be fetched again for training.
- LinkSeg, SCALE, our own comparison B, and A+C are not built. Fine-tuning is not part of this.

The trial in part 1 passed on 28 December: at most 5,070 MiB on the card, and 57 of 57 starts the same.

## 1. Running the models on the PC

### After the song, never before it

Splitting stays as it is, and a song is ready as soon as it is today. Sections are a **separate task** that the worker asks for only when no song
waits. New songs and old songs go through the same list:

1. drum marks and C, newest song first
2. A, once every song has the first two

One task is one model for one song. While it runs, the worker asks the NAS every 5 seconds whether a song is waiting. If so, it stops the model's
process, which frees the graphics memory, and takes the song. The task goes back on the list and doesn't count as a failure.

A task that fails never touches the song: no sections code may change a song's `status`, `progress` or `error`.

The same five-second question keeps the PC marked as present. Otherwise STEM would call it "away" after a minute of finding sections.

### Fitting C into the GTX 1080

In the test, C reserved 7.7 to 10.2 GB. Windows quietly lent it normal memory for what the card lacks, which is slow and can disturb everything else on
the card. The desktop, subtitles and photo recognition on this PC use the card too. So C gets a hard limit:

| Measure | Why |
|---|---|
| One model on the card at a time: MuQ, then MusicFM, then SongFormer's own small part | The test kept all three there |
| MuQ and MusicFM in half precision, and only their first 10 layers | Only layer 10 is used |
| Attention in blocks of 128 instead of 256 | Less memory at once, same result |
| PyTorch may take at most **5 GiB** (`set_per_process_memory_fraction`) | Beyond it C gets an error instead of borrowing memory |
| It starts only with 5.75 GB free on the card, 4.5 GB of free normal memory, and the card under 30 % busy in two looks 10 s apart | A game or another program comes first. Otherwise the worker looks again after 10 minutes |
| Own process with the lowest priority and two processor threads. At most 30 minutes | |

**Out of memory:** the process ends with its own exit code, so the card is empty again. The task waits an hour. After the third time the song
gets no sections from this version. The trial showed that C doesn't fit the processor way first planned here: it ran out of memory at 5.5 GB. It plays as
always, and a new version of the model tries again. Other errors are tried three times in all.

A has the same limit and the same rules. It reserved up to 5.5 GB in the test, partly memory it no longer needed.

These numbers are a plan, not a measurement. **The first building step is a trial** with the real container on the real card. It stops the project if
the plan doesn't hold:

- the four test songs, plus one of over 8 minutes made by joining two. C works in windows of 7 minutes, and no test song filled one
- the starts must match the test's within one bar, for at least 55 of 57
- splitting a song straight after C was stopped must take no more than 5 % longer than without C
- the processor way is measured too

| Trial says | Then |
|---|---|
| At most 5 GiB, same starts | Build as described |
| Too much memory or other starts, but under 30 minutes per song on the processor with at most 5 GB of memory | C always runs on the processor |
| Neither | Stop, and ask the owner |

One mistake in SongFormer's own script must not be copied: it never ends if a song is only a few hundredths of a second longer than a multiple of
7 minutes.

### What the models hear

Always the sum of the six stored parts, also when the original file is still there. YouTube songs have no original on the NAS, and this way every
result can be repeated later. The worker fetches the lossless pieces from the NAS and keeps them until the next song.

### Installing and updating

A and C need different versions of the same packages, and neither fits with the splitter's. The PC runs the worker as a Docker image, updated with
`docker compose pull`. That stays the only thing to update:

- The image brings two small folders, `sections/songformer` and `sections/allinone`, each with a `pyproject.toml` and a **lock file**. It also brings a
  list of the model files with address, fixed version, size and SHA-256.
- The worker installs them in the background with `uv` into its own volume, `/work/sections`, without using the card. Both use the same PyTorch, which is stored once.
  Expect roughly 10 GB, once.
- The folder's name contains a fingerprint of the lock file. A release that changes it installs a new folder beside the old one, tries it, and
  then deletes the old one. If installing fails, the old one goes on. Splitting never waits for any of this.
- The worker tells the NAS which models it can run, with their versions. The NAS only hands out those.

The models are not put into the image, for two reasons: it would grow from one PyTorch to three, and the image is public while MuQ's weights may not be
passed on freely.

The other way to run the worker, the Windows launcher in `stem/deploy/windows`, isn't in use. Its bundle has no such folders, so a worker from
it offers only the drum marks. Splitting works there as before.

**Versions:** messages about sections have their own number, `SECTIONS_PROTOCOL`. `PROTOCOL` stays 4: raising it would stop splitting whenever the PC is
updated before the NAS. An older NAS answers "not found", and the worker asks again an hour later.

## 2. What is stored

Everything is in STEM's database on the NAS, which is backed up daily. New tables (schema 3):

| Table | One row for | Holds |
|---|---|---|
| `section_songs` | a song | video, title, length and beats, so that the rest still makes sense later |
| `section_runs` | a song, model and version | the **raw answer** exactly as the model gave it, the sections made from it, when, how long, memory, card or processor |
| `section_tries` | a song, model and version without a result | tries, last reason, not before when |
| `section_lists` | a person and a song | the list as it stands, which run it started from, `checked` with its time, last change |
| `section_changes` | one correction | what it was, what it became, when, which run it was made on, who |

A version names everything that can change the answer, for example `139b2aa-half-420`: code, precision and window. The run also says which version of our own
rules made the shown sections.

**From raw to shown,** the rules of the test: each start goes to the nearest beginning of a bar, and parts under 4 bars join a neighbour. New here:
the first part begins at 0:00, and silence joins the part beside it. A song without beats keeps the model's times, with parts of at least 8 seconds. Shown sections
always join up: a part ends where the next begins.

**Drum marks** come from the test's own calculation. STEM sends all changes and all possible fills. The app shows only fills that begin one or two bars before a
part, so they stay correct when somebody moves a start.

### Untouched, started, checked

| State | How it gets there | Counts in the comparison |
|---|---|---|
| Untouched | nobody changed anything. **It doesn't mean correct** | no |
| Started | at least one correction | no |
| Checked | the person pressed **This song is right** | yes, also without a single correction |

Changing something after that makes the song "started" again until the button is pressed once more. An undo is stored as a correction of its own. Nothing is ever
erased from `section_changes`.

### On its way

- **To the app:** inside the song's answer, in a new field `sections`, like the beats.
- **From the app:** `PUT songs/{id}/sections` with the whole list, whether it is checked, and the corrections STEM doesn't have yet. Cloudflare's gateway needs
  **one new line** for this and is deployed by hand, after the NAS and before the app.
- All times on the way and in STEM are times **in the split**. A person's video can start earlier or later (`shift`). Only the app's screen converts.

| Situation | What happens |
|---|---|
| Offline, or STEM away | The correction is stored on the phone and shown at once. It is sent when STEM answers again. Sections stay visible with the normal video |
| Older STEM | No field `sections`: the page looks as it does today |
| Older gateway | Corrections stay on the phone until it knows the new line. The song plays |
| Older app | Ignores the field |
| STEM hasn't looked at the song yet | "STEM hasn't looked for the sections yet. It does that when the PC is free." |
| New version of the model | People without corrections see the new sections. A corrected list stays as it is |
| One person, two phones | The latest change wins for the list. The corrections from both are kept |
| Several people, one song | Everybody has their own list and sees only that. Nobody can tell that somebody else has the song |
| Song deleted from STEM | Its sound goes. Its model answers, lists and corrections stay, and so do its title, length and beats |

**The person's own sections** stay in the app, in `Song.sections`, where neither STEM nor the new code writes. They are not sent.

**Good enough for training:** a checked song has its sound (six parts), beats, a fixed set of names, exact starts and the model's answer. Names people
typed themselves are stored beside the kind, never instead of it.

## 3. On the phone

See the picture. The existing Sections sheet, its rows, its Edit button and the loop stay.

### The way in: the Sections button

It is the button of today: **More > Song options > Sections** on the normal page, **All settings > Sections** in fullscreen. There is no other way in.
In Song options it gets a row of its own, 64 px high, above `Clear loop`. Under its name it says what is behind it. All settings uses the same button with the same words:

| Situation | Words |
|---|---|
| Found, nothing changed | `STEM found 13 parts · not checked yet` |
| Corrected, or changed after checking | `13 parts · corrected, not checked yet` |
| Checked | `13 parts · checked by you` |
| Not looked yet | `STEM hasn't looked yet` |
| Nothing found | `STEM couldn't find parts` |
| Song without STEM, or an older STEM | `2 of your own`, or `Save a loop as a section` if there are none |

In the two rows without found parts, ` · 2 of your own` follows if there are any. One part is `1 part`.

Pressing it closes Song options or All settings and opens the docked list. `Done` or Escape leads back to the page, or to fullscreen, not to Song options. The keyboard's
focus then goes to `More`, or to `All settings` in fullscreen.

### The normal page

Above the timeline comes a row with a letter for each part, and below that the drum marks. It only shows where one is and takes no touch: at 390 px a part is
often only 25 px wide. The bar stays as it is: a wide Play, and below it Loop, Drums, Click, Speed, Sounds and More.

| | Looks like | In the list |
|---|---|---|
| Found by STEM | dashed outline, letter | `Found by STEM` |
| Changed by the person | solid outline, letter | `Changed by you` |
| Playing now | filled light | `Looping` as today, when it loops |
| Drums change | orange diamond | `Drums change at 1:03` |
| Fill | orange stripes | `Fill at the end` |
| Own section | green line with its name, below the timeline | under the heading `Your sections` |

Shape and words carry the meaning, not colour.

### The list

At the top `Undo` and `Done`, then the found parts, then **This song is right**, then `Your sections`. Tapping a part loops it and **the list stays open**, because it covers
nothing and the next part is then one tap away. Today the sheet closes after a tap.

### Correcting

`Edit` opens under a part:

- **Start:** `− bar`, `− beat`, `+ beat`, `+ bar`, and `Start it here` for the moment that is playing. The song then plays from 2 seconds before the
  new start. Without beats the four steps are 1 s and 0.1 s.
- **Name:** Intro, Verse, Pre-chorus, Chorus, Bridge, Solo, Instrumental, Break, Outro, or one's own name. Numbers are added by themselves.
- **Split here** at the moment that is playing, on the nearest bar.
- **Merge with next:** both together keep this part's name. **Delete:** the part before takes its time. For the first part, the next one does.
- **Undo** at the top, up to 20 steps, also after closing the app.

Below the list: `Heard the whole song, and every start and name is right?` and the button **This song is right**. Then `Your sections`, as today. To make a found part
one's own, loop it and press `Save loop`. The name is filled in already. That one also remembers the best clean speed.

### Nothing on the video

Today every sheet slides over the page and covers part of the player. For correcting, that is against YouTube's rules and useless as well, since one has to watch and
listen. So on video pages the Sections sheet becomes **docked**: a part of the page, without the dark layer.

- **Upright:** the video moves up, the timeline stays, the list scrolls below, Play stays at the bottom. The app's own top bar and the row below Play make room until the list closes.
- **Sideways and in fullscreen:** the list is 300 px wide beside the video, which gets smaller. The player is never smaller than 200 × 200 px.

The other sheets (Speed, Sounds, Song options) still cover the player, as today. This plan doesn't change them; the docked way is made so that they can follow.

### Fullscreen

Only grey words in the left strip: this part, the next one, and `fill` when one comes first. They dim with the icons, but only to `#767c84`, so that they stay readable.
No row of letters and no colours. The list is behind `All settings` > `Sections`.

## 4. Comparing A and C

Only checked songs count, whoever checked them. A checked list is the truth, whichever model the person started from. Every version of every model is measured against it, after the same
rules for shown sections:

- **Starts found:** a start within one bar of a right one, each used once. The first part doesn't count. Without beats: within 2 seconds.
- **Missed** and **too many**
- **Right name:** the share of the song's time with the right kind. Solo, Instrumental and Break count as the same, because C only knows one of them
- **Fixes per song:** missed + too many + found starts with a wrong name. This is the number that matters: how much work the model leaves

**Several people, one song:** the models are measured against each person's checked list, and the song gets the average. So every song weighs the same, whether one person checked
it or five. If two people hear a chorus begin in different places, no model can please both, and that costs both models about the same. A person counts once per song, with
their latest checked list. A song that was deleted and fetched again is still one song, known by its YouTube video.

**"20 checked songs"** therefore means 20 different songs that at least one person checked, not 20 times somebody pressed the button.

The owner sees it in STEM's own web app, under **People > Sections**: how many songs are checked, started, untouched and still waiting; one line per model and version; and one
sentence:

- under 20 checked songs: `4 of 20 songs checked and done by both models. Too early to tell.`
- from 20 on, a model is called better only if it needs at least one fix fewer per song on average **and** is better in two thirds of the songs where they differ. Otherwise:
  `Too close to call.`

A song is `checked` there if anybody checked it, otherwise `started` if anybody corrected it. The page shows **numbers only**: no names, no song titles, no corrections, and not how
many people checked a song. STEM stores who made a correction only to give people their own list and to count them once.

**A caveat the page also states:** people correct what C shows them. A start that is nearly right often stays, so C has a small advantage.

## 5. Licences

| Part | Code | Weights |
|---|---|---|
| **MuQ**, inside C | MIT | **CC BY-NC 4.0: not for commercial use** |
| SongFormer | CC BY 4.0, name the authors | CC BY 4.0 |
| MusicFM, inside C | MIT, one file Apache 2.0 | MIT |
| all-in-one-infer (A) | MIT | step 3 looks it up and writes it down |

This is fine for a private app without payment. **Before TempoDojo is sold, shows adverts or charges for codes, C must go or MuQ needs a licence.** That also goes for anything
trained from it. The same sentence is written where a sale would pass by: at the top of `stem/README.md`, in `docs/deploy.md`, in the new `stem/LICENCES.md`, beside the
model files in the code, and on the owner's Sections page.

## Not in this plan

Fine-tuning, correcting drum marks, sections in STEM's own player, sections for songs without STEM, sharing own sections.
