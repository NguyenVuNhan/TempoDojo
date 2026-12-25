# Practice player on the NAS, heavy work on the PC: design

Date: 2026-12-24. Status: approved by the owner on 2026-12-24.

Builds on `2026-12-23-stem-practice-player-design.md`. Everything there still holds unless this document changes it. It replaces that design's "How it runs", "Reaching it from the phone", the shared settings under "Remembering", and its exclusion of accounts and more than one user, and its limit to Chrome on Android.

Tags: **[Owner]** the owner said it, or saw it described and agreed. **[Call]** the designer's choice, which the owner can overrule.

## Why

The app works, but it all runs on the owner's PC. That PC is powerful but not always available. The owner practises in their studio with a phone, and wants a few invited people to use the app too, from their own phones and PCs. If the PC drops out today, everyone's music stops.

The owner has a Synology NAS that is always on. So the reliable machine should hold the songs and serve the app, and the powerful one should only do the heavy work.

It succeeds if a practice session or lesson carries on without anyone noticing that the PC has crashed.

## Goals [Owner]

1. A song that is ready plays with the PC switched off.
2. The PC does only the heavy work: splitting songs and finding beats.
3. PC or network trouble causes delays, never lost or broken songs.
4. The invited people open the app in a browser, on phone or PC, with nothing to install.
5. Everyone sees the same songs. Each person has their own settings.
6. It starts on a free Synology address.

## Not included [Owner]

- Public sign-up.
- Seeing or copying another person's settings.
- Playing without a connection.
- More than one PC doing the heavy work.

## What would make it a failure

- Anything that makes playing depend on the PC.
- Someone without an account reaching a song, the song list, or the NAS's own admin pages.
- One person changing what another person hears.
- A song marked ready with parts missing or damaged.
- More moving pieces than the owner can keep running. Two services is the intended number.

## The two services

| | NAS service | PC worker |
|---|---|---|
| Runs on | A small Intel Synology NAS with little memory, in one container under Container Manager | The current PC (Windows 10, NVIDIA card) |
| Does | Web page, sign-in, accounts, songs, settings, the queue | Decodes the file, splits it, finds beats, prepares waveforms and audio pieces |
| Keeps | Everything that matters | Only the AI models, its key, and the job in progress |
| Never has | AI software or a graphics card | A web page, or anything another machine connects to |

**The worker always contacts the NAS, never the other way round. [Owner]** The PC needs no open ports and no fixed address.

Both live in this repository and share the definitions of the messages between them. **[Call]** The NAS service must install and run without PyTorch or any other AI package, on Linux x64. Its processor has no AVX instructions, so its packages must not need them. The current single-PC way of running goes away; for development, both services can run on one machine. **[Call]**

The NAS service should stay under about 300 MB of memory with three people playing. **[Call]** Nothing in it may load a whole song into memory.

## Behaviour

### Adding and processing a song

1. Anyone signed in adds a file. The NAS stores it and lists it as waiting. This works with the PC off.
2. The worker asks for work every few seconds and takes the oldest waiting song. One song is processed at a time.
3. It downloads the file, does the work, and reports progress regularly. Those reports also show the NAS that it is alive.
4. It uploads the result as many small files (the 5-second pieces in both sizes, plus beats and waveforms), each with a checksum.
5. When the worker says it is finished, the NAS checks that every expected file is present and intact. Only then does the song become ready, in one step.

When things go wrong: **[Owner]** for the outcomes, **[Call]** for the numbers.

- **The worker goes quiet.** After 5 minutes without a report, the song returns to the front of the queue.
- **Only the network dropped.** The worker keeps its result on disk and carries on from the first piece the NAS lacks, even if the song had gone back in the queue. It must not split the song again.
- **The PC crashes on the same song three times.** The song is marked failed with a plain reason, so it cannot block the queue for ever.
- **A step hangs.** The worker stops any step that runs longer than 20 minutes and reports a failure.
- **An old report arrives late.** A worker that has lost a job cannot change that song's state or overwrite a newer result.
- **The song is deleted during processing.** The worker is told at its next report, stops, and discards the work.
- **The song is deleted while someone else plays it.** The delete goes ahead. The confirmation says it removes the song and everyone's settings for it. The other person's player stops with "This song was deleted." **[Call]**
- **The file isn't audio.** The song fails with the same message as today. The NAS checks only the file type and size when it is added, because decoding happens on the PC.
- **The NAS runs out of space.** Adding a song, or finishing one, fails with the existing plain message. Ready songs are not affected.

In the list, a waiting song says **Waiting for the PC** when the worker has not been in touch for a minute, and **Waiting** otherwise. **[Call]**

### People and permissions

- There are two kinds of account: the owner, and members. **[Call]**

| | Member | Owner |
|---|---|---|
| Play, loop, fix the click for themselves | yes | yes |
| Add songs | yes | yes |
| Rename, delete, retry failed songs | no | yes |
| Manage accounts | no | yes |

**[Owner]** for the split between the two. Controls a member can't use are not shown, and the NAS refuses them anyway.

- The owner adds a person by typing a name. The app shows a link, valid once and for 7 days, that the owner sends however they like. The person opens it and chooses a password. A forgotten password is handled with a new link. No email is sent or stored. **[Call]**
- The very first owner account is made with a one-time setup code that the NAS service writes to its log. **[Call]**
- People stay signed in on their devices for 90 days after last use. **[Call]** Anyone can sign out. When the owner removes a person or makes them a new link, that person's devices are signed out at once.
- Removing a person deletes their settings. Songs they added stay. **[Call]**

### Settings

- Each person has their own speed, volumes, mutes, loop, click on/off, click volume and click fixes for each song. **[Owner]**, including click fixes.
- A person opening a song for the first time gets the defaults and the detected beats, never another person's settings.
- One person's own devices share their settings, as today: the latest change wins, and only changed settings are saved.
- Solo stays temporary and unsaved.

### Devices

- The invited people mostly use iPhones and iPads. **[Owner]** Safari on iPhone and iPad is now a full target, beside Chrome on Windows and Android. Every browser on an iPhone or iPad should be assumed to behave like Safari.
- Target iOS and iPadOS 17 or newer, unless the first test shows their devices are older. **[Call]**
- An iPhone gets the phone layout. An iPad wider than 800 points gets the PC layout, including click fixing, with touch targets of at least 44 px and gestures that work by finger: tap to jump, drag to choose a loop, pinch to zoom. **[Call]**
- Sound must play even when the iPhone's silent switch is on. Safari mutes this kind of sound by default. **[Call]**
- When the screen locks, a call comes in or the person switches apps, playback may stop. On return the app shows it as paused at the right place, and one tap resumes it. **[Call]**
- The screen stays awake while playing, where the device allows it.

### Two sizes of every song

- The worker makes a full-quality copy (as today) and a small compressed copy, aiming for about 0.8 Mbit/s for all six parts together, roughly 30 MB for a five-minute song. **[Owner]** for having it, **[Call]** for the size.
- Devices in the studio get full quality. Devices elsewhere get the small copy. The app decides by itself. If it can't tell, it uses the small copy. **[Call]**
- If Safari turns out not to unpack the full-quality format, iPhones and iPads use the small copy everywhere. **[Call]**
- In the small copy the parts must line up with each other and with the click as exactly as in the full one, with no gap where pieces join. Compressed formats often add silence at the edges, so prove this with a measurement before building on it.
- For songs that are already split, the small copy is made from the full one, without splitting again.

### Audio kept on the device

- Audio a device has already loaded is kept there and reused, so opening a song again, or looping a part, uses little or none of the studio's upload. **[Owner]**
- It keeps the most recently played songs, up to about 1 GB, and drops the oldest first. If the device refuses the space or clears it, the app simply loads the audio again. Safari may clear it after about a week without use. **[Call]**
- Signing out, or being signed out by the owner, clears it. A deleted song is cleared the next time the app opens. **[Call]**
- This is only for speed. Opening the app still needs a connection and a sign-in.

### Screens

New, in the same look as the rest: **[Call]**

- **Sign in:** name and password.
- **Choose a password:** opened from the link.
- **People:** owner only. A list with add, new link, and remove (which asks first).
- The library gains a small menu with the person's name, People (owner only), and Sign out.

If a sign-in expires while a song is open, music already loaded keeps playing, and the app asks the person to sign in again without losing their unsaved changes.

The current messages that say "the PC" where they now mean the NAS must change, for example "Can't reach the PC. Check that it's on and connected." Fixing the click stays on the larger layout only (PC and wide iPad).

## Reaching it

- The address is a free Synology one, `<name>.synology.me`, with a free certificate managed by the NAS. **[Owner]**
- The NAS's built-in reverse proxy receives the secure traffic and passes it to the container. The container itself is reachable only from the NAS. **[Call]**
- The router forwards one port to the NAS, for the app's secure address only. The NAS's admin pages must not be reachable from the internet by any name or port. **[Owner]** Prove this from outside the network, including by opening the bare public address.
- The address is one setting. Moving to the owner's own domain, or to Cloudflare in front of the NAS, must need no code change. **[Owner]** agreed.
- The worker's address for the NAS is a separate setting, always https, because some routers can't reach their own public address from inside. **[Call]**
- Setup instructions for the NAS and router are part of this work, written for the owner to follow. The owner does those steps themselves; the builder doesn't sign in to the NAS or router. **[Call]**

## Security

The app will be on the public internet, so sign-in is not optional.

- Every request needs a signed-in person or the worker's key, except the sign-in and choose-a-password screens and the static files of the web page. This includes audio pieces.
- Passwords are at least 10 characters and stored with a slow, salted hash. Links, sessions and the worker's key are stored only as hashes.
- Repeated wrong passwords slow down, per account and per address, without letting a stranger lock the owner out for good. The real address comes from the reverse proxy's header, trusted only from the proxy.
- Messages don't reveal whether a name exists.
- Session cookies can't be read by scripts and are sent only over https. Requests that change something must come from the app's own address, as the existing check does today.
- The worker's key can only take jobs, download the file of the job it holds, and send that job's progress and results. It can't list songs, read settings or manage people. The owner can replace it.
- File names from uploads are never used as paths, as today. Uploads are limited to 300 MB. **[Call]**
- Sign-ins, failed sign-ins and account changes are logged, without passwords, links or keys.
- The container runs without administrator rights and can write only to its own data folder.

The songs are the owner's own copies, shared only with people they invite. There is no public link to a song.

## Moving over

- Both songs in `E:\stem-ai-library` move with their titles, dates, audio pieces, detected beats and the owner's settings, which become the owner's personal settings. They are not split again. **[Owner]**
- Moving can be repeated safely if it is interrupted.
- The originals on the PC are never changed or deleted. The owner deletes them when happy.

## Running it

- The worker starts with Windows, without anyone signing in if that proves reliable with the graphics card, otherwise at sign-in. It restarts itself after a crash. It keeps a log the owner can open. **[Call]**
- The container restarts by itself after a NAS restart or update.
- The web page and container are built on the PC, not on the NAS, which is short of memory. Updating the NAS is one documented routine. **[Call]**
- Everything the NAS service stores is in one folder, so the owner's normal NAS backup covers it. The document says how to restore it.
- If the worker and the NAS service are from incompatible versions, the worker says so in its log and takes no jobs. The song list then says **The PC needs updating**. **[Call]**

## Check first

These could change the design, so test them before building on them. The owner has to take part.

1. **Does the player work on a real iPhone and iPad?** Do this first, because it is the biggest unknown. Test on an invited person's own devices, with the real player and one song: does it unpack both sizes, play six parts for five minutes at 100%, 70% and 50% without dropouts or the tab reloading, loop cleanly, play with the silent switch on, and recover after the screen locks? Desktop tools can't stand in for this. No source was found that confirms Safari unpacks FLAC the way the player does it.
2. **Can the studio be reached from outside?** Some internet providers share one public address between homes. If this one does, the fallback is Cloudflare with a domain the owner buys. Nothing else in this design changes.
3. **Do large uploads get through the NAS's reverse proxy?** Others report size errors and dropped connections. Test a 300 MB file from a phone. If it fails, send files in parts.
4. **What is the studio's upload speed?** Two people outside need about 1.6 Mbit/s together with the small copy, against 5.2 with the full one. Loading ahead needs some room on top, so aim for at least 3 Mbit/s.
5. **Does the address work from inside the studio, on the studio's own Wi-Fi?** Some routers can't reach their own public address. If this one can't, the setup adds a local name entry on the router or NAS, so the same https address works inside for both phone and worker. **[Call]**
6. **Does the player work on the owner's real phone?** This is still untested, and it no longer needs Tailscale once the address works.

A small test page is enough for 2 to 4. For the device tests, an https address is needed. If the NAS address isn't ready, use a temporary private one.

## Left to the builder

- Frameworks and libraries, how accounts, sessions and the queue are stored, and message formats. The current code is FastAPI and React, with songs stored as folders; keep what fits.
- How the worker is installed as a background program, and how the container image reaches the NAS.
- Exact timings other than those given here.

## Done when

- With the PC off, the owner and one other person play different songs, or the same one, at the same time with their own loops and speeds.
- A song added from a phone while the PC is off is ready soon after the PC comes back, with nobody touching the PC.
- Unplugging the PC's network during splitting, and again during the upload, still ends with a correct song, without splitting it twice when only the upload was cut off.
- Black Parade on the NAS sounds the same as before, with 14 even clicks in the 1:43 break and the click running through 4:48.
- The invited people do the same on their own iPhone or iPad, from outside the studio, without dropouts.
- Opening a song a second time on the same device loads almost no audio from the NAS.
- Without signing in, nothing but the sign-in page can be reached, checked from outside the studio.
- A member can't rename, delete, retry or manage people, even by calling the service directly.
