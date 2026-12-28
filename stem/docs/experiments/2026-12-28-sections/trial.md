# Song sections on the GTX 1080, 28 December 2026

**Outcome 1. Build as described on the graphics card.** SongFormer (C) matched 57/57 starts within one bar against the required 55/57, reserved at most 5,070 MiB and completed the nine-minute song. All-in-one-infer (A) matched 50/50 and reserved at most 4,220 MiB. Splitting after stopping C took 0.63% less time, within the 5% limit.

**C's processor fallback failed on both songs.** A song that exhausts GPU memory may therefore get no sections on this PC. The GPU trials did not require fallback.

## Graphics card

All memory figures are MiB. Reserved is the peak reported by PyTorch under a 5,120 MiB limit. Card is the largest sample of total use across the PC, including the desktop, driver and other programs. RAM is peak process RSS. Seconds include imports, reading the FLAC files, loading the models and inference, excluding Docker startup.

| Model | Song | Length (s) | Reserved | Card | RAM | Seconds | Starts matched |
|---|---|---:|---:|---:|---:|---:|---:|
| C | The Fate of Ophelia | 226.23 | 5,070 | 5,751 | 3,884 | 113.01 | 12/12 |
| C | C.h.a.o.s.m.y.t.h. | 317.42 | 4,880 | 5,567 | 3,903 | 62.60 | 13/13 |
| C | Welcome to the Black Parade | 314.75 | 4,844 | 5,526 | 3,921 | 64.48 | 17/17 |
| C | Viva La Vida | 242.10 | 4,252 | 4,944 | 3,869 | 51.85 | 15/15 |
| C | Ophelia + C.h.a.o.s.m.y.t.h. | 543.65 | 4,956 | 5,643 | 3,986 | 77.83 | No reference |
| A | The Fate of Ophelia | 226.23 | 3,946 | 4,625 | 1,182 | 33.52 | 10/10 |
| A | C.h.a.o.s.m.y.t.h. | 317.42 | 1,308 | 1,997 | 1,185 | 37.34 | 12/12 |
| A | Welcome to the Black Parade | 314.75 | 1,750 | 2,431 | 1,183 | 41.78 | 15/15 |
| A | Viva La Vida | 242.10 | 4,220 | 4,901 | 1,187 | 34.86 | 13/13 |
| A | Ophelia + C.h.a.o.s.m.y.t.h. | 543.65 | 2,466 | 3,147 | 1,223 | 60.09 | No reference |

The four songs in table order are `06ed74fc6da4`, `2dd9737753e3`, `db8e4e3083f5` and `ebf001e5be5f`. I applied `compare.py`'s `snap` from `test/section-finding` to both runs, using the earlier repaired bar grid, merging sections under four bars and excluding the first start. Every internal start landed on the same bar as in `*C.json` or `*-ai.json`. This measures repeatability, not musical correctness.

The earlier C run used the original MP3 for Ophelia and Black Parade. This time C always heard the sum of all six parts. A took bass, drums, vocals and the sum of guitar, piano and other. The joined song concatenated the FLAC pieces of each part. C processed windows starting at 0 and 420 s and returned 27 sections through 543.62 s. A returned 24 through 543.66 s. A separate check of C's window loop covered tails of 0, 1, 1,024 and 1,025 samples.

## Processor

The Ryzen 5 1600 ran the shortest and longest inputs. Neither finder reserved GPU memory on CPU. Card use here includes unrelated activity. For an interrupted process, RAM is a lower bound from the last sampled high-water mark and seconds are time to container exit, including startup.

| Model | Song | Card (MiB) | RAM (MiB) | Seconds | Starts matched |
|---|---|---:|---:|---:|---|
| C | The Fate of Ophelia | 803 | ≥4,980 | 57.28 to failure | No output |
| C | Joined | 1,393 | ≥5,581 | 75.53 to failure | No output |
| A | The Fate of Ophelia | 573 | 1,669 | 128.38 | 10/10 |
| A | Joined | 580 | 3,168 | 300.86 | No reference |

Both C runs stopped in MuQ. Docker confirmed an out-of-memory kill (137) at the 5,500 MiB container limit. RSS can include shared pages outside that accounting. The OS killed Python before it could return code 3. C's completion time, exact peak RSS and processor starts could not be measured. An initial CPU check using the handover's full-precision encoders also ran out of memory after 82.67 and 66.76 s respectively. The table uses half precision for both encoders as on the GPU. A's joined output was identical on both devices.

## Splitting after stopping C

I ran `python -m stemapp.worker.split_cli` directly in two fresh containers from the same image, with the same preloaded splitter weights and stereo WAV made from Ophelia's parts. Both runs wrote all six WAVs. Wall times include container startup and exit, sampled about every 0.75 s.

| Run | Split (s) | Change |
|---|---:|---:|
| Alone | 105.594 | — |
| After stopping C | 104.924 | −0.63% |
| Including stop and checks | 106.263 | +0.63% |

I stopped C at 51.14 s during MuQ with the GPU at 99% load. Total card use fell from 5,739 MiB to 1,369 MiB after 0.387 s and back to 552 MiB after 0.497 s. The next split started 1.339 s after the stop request. This single pair passes the 5% limit. The difference between split times is smaller than one polling interval.

## Conditions

I used the running worker's image ID `a621bf55a0b2` in separate containers with no worker key, queue or production volume. The trial used two CPU threads, low priority for the finders, a 5,500 MiB container limit with no extra swap, and locked Linux environments with torch 2.7.1+cu126. The finders ran offline. A imports demucs-infer at startup, so its package stays installed. No Demucs weights or separation were used.

I checked worker logs, free memory and GPU load twice ten seconds apart before the model runs, then polled the logs and card during each run. No STEM job interrupted a measurement. In the container, `nvidia-smi` reported 7,505 MiB free and 2% load at one check. `/proc/meminfo` showed 6,043,036 KiB MemAvailable out of 8,133,392 KiB. This is WSL memory. The card samples used the host's `nvidia-smi` about once per second and may miss brief peaks.

## Reuse

I copied the local weights from the read-only earlier trial, checked all three C weight hashes against `round2/setup.ps1` and installed the locked environments. I retained the isolated Docker volume `section-trial-models` (9.2 GiB on disk including environments, uv cache and splitter). Mounted at `/models`, it contains `C/bin/python`, `A/bin/python`, `MuQ-large-msd-iter/`, `MusicFM/`, `facebook/`, `SongFormer/src/`, `SongFormer.safetensors` and A's `hub/` cache. Both programs take `/models` as the models folder. MuQ weights are CC BY-NC 4.0.
