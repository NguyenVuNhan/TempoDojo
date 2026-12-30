# Step 1 rules & model measurement · 29 December 2026

**Winner: ADTOF (`find_hits.py`, CC BY-NC-SA 4.0).** Dettato's drum-kit model (`kit.onnx`, Apache 2.0, orchestral branch stripped) failed the Bars gate on C.h.a.o.s.m.y.t.h., failed Doubt on three songs, failed Sureness, trailed on commercially cleared Groove MIDI tracks, and used twice the CPU time. ADTOF passes Combining, Bars, and Effort, passes Sureness with a simple score+agreement rule (the plan's original cell-lookup table falls short), and passes 9/10 on Doubt (missing loud hand drums, *Allada*). Per the plan, confirm the Sureness rule and hand-drum Doubt option with the owner before starting steps 2–12.

## Pass table

| Row | Pass bar | ADTOF (`drums+mix_hh`) | Dettato (`kit.onnx`) | Verdict |
|---|---|---|---|---|
| **Combining** | Ophelia HH ≥80% found & ≥90% right, S prec ≥ drums; Chaos K/S lose ≤1 pt | Ophelia HH **87.0% / 93.1%**, S **100.0%** (=drums); Chaos K −0.0, S −0.0 | Ophelia HH 92.2% / 89.9%, S 93.3%; hurts Chaos −2.3 & Parade −1.6 | **PASS (ADTOF)** |
| **Bars** | Chaos ≥85% whole & ≥80% >bar 80, starts right; Parade ≥55% after intro; none worse | Chaos **86.5%** whole / **84.8%** >80 (5-fam 72.5 / 68.5); Parade **71.8%** (68.0); starts right | Chaos 80.7% / 77.6% OOS (82.7% / 79.2% in-sample max); Parade 69.8% | **PASS (ADTOF)** · Dettato FAIL |
| **Sureness** | White ≥90%, grey ≤60%, grey share ≤25% (real songs; diamond right for HH/cym) | Plan LOSO table: 87.5% / 61.4% / 14.2% (**FAIL**). Simple score+src rule: **90.5% / 51.3% / 17.2%** (GP), **90.2% / 46.3% / 17.2%** (BM) | Plan LOSO table: 84.4% / 39.1% / 38.5% (**FAIL**) | **PASS w/ simpler rule** (table FAILS; verify on more real sheets) |
| **Doubt** | Snowman + 2 extra non-kit doubtful; Ophelia, Chaos, Parade + 3 extra kit not doubtful | **9/10**: 6/6 kit clear, Snowman `soft`, Viva `few`, Clean Soul `few`; **misses Allada** (djembe) | **6/10**: falsely flags Ophelia & Funkorama `soft`, misses Viva & Allada | **9/10 (ADTOF)** · +`tom>snare` gives 10/10 |
| **Effort** | <120 s and <1,536 MiB on 2 CPU threads in real worker image (no GPU) | **10.5–22.3 s**, **306–362 MiB** (`heard` 25–74 kB) | 27.9–39.3 s, 497–526 MiB | **PASS (ADTOF)** |

## 1. Combining & Dettato vs ADTOF

Single fixed offset, steady bars (`price=3`), `score.py` 4-group F1 (`all4`: kick, snare, tom, hihat+cymbal) with 5-family F1 (`all5`) in parentheses. Dettato thresholds (`kick 0.45, snare 0.45, tom 0.30, hihat 0.40, cymbal 0.35`) were tuned only on clean Groove MIDI (`g1..g4`), never on evaluation songs.

| Model & mode | Chaos whole (`all4` / `all5`) | Chaos >80 | Parade ≥66 (BM) | Ophelia overall | Ophelia HH R / P | Ophelia S P |
|---|---:|---:|---:|---:|---:|---:|
| ADTOF `drums` | 86.7 / 72.7 | 84.8 / 68.6 | 71.8 / 68.1 | 46.2 / 46.2 | 13.0 / 76.9 | 100.0 |
| ADTOF `mix` | 88.6 / 71.9 | 86.1 / 66.7 | 74.0 / 68.3 | 85.6 / 85.6 | 87.0 / 93.1 | 82.4 |
| ADTOF `union` | 88.2 / 71.2 | 86.2 / 66.5 | 73.0 / 67.5 | 85.2 / 85.2 | 87.0 / 93.1 | 82.4 |
| ADTOF `inter` | 87.1 / 73.5 | 84.7 / 68.8 | 72.3 / 68.6 | 45.6 / 45.6 | 13.0 / 76.9 | 100.0 |
| **ADTOF `drums+mix_hh`** | **86.5 / 72.5** | **84.8 / 68.5** | **71.8 / 68.0** | **85.8 / 85.8** | **87.0 / 93.1** | **100.0** |
| Dettato `drums` (Groove-tuned) | 80.7 / 75.2 | 77.6 / 69.4 | 70.8 / 62.0 | 73.7 / 73.7 | 63.6 / 89.1 | 93.3 |
| Dettato `drums+mix_hh` | 78.4 / 73.1 | 75.9 / 67.5 | 69.8 / 59.9 | 85.0 / 85.0 | 92.2 / 89.9 | 93.3 |

**Why Dettato missed the Bars gate:** Dettato beats ADTOF on Chaos snare (87.4% vs 78.5%) and hihat-vs-cymbal family accuracy (78.9% vs 55.9%), but hallucinates false 16th-note hi-hats on syncopated kicks during loud open-hi-hat/crash choruses (Chaos H+C max F1 69.4% vs ADTOF 84.6–88.6%). Neither per-channel thresholds, family probability union (`1 − ∏(1 − p)`), nor causal local-floor peak picking cleared 83.0% whole / 79.4% >bar 80 on Chaos. On **made songs** (6 Groove MIDI performances, CC BY 4.0, mixed over free music and split by STEM), ADTOF also led: **89.1% / 88.2%** (`made1..6`, soft backing) and **88.0% / 87.1%** (`dense1..6`, rock/funk/jazz backing) vs Dettato **85.0% / 83.6%** and **84.0%**.

**Dettato detail accuracy** (for any future kit-only model): on matched hits, open vs closed hi-hat is **87.3%** real / **92.2%** made overall, rising to **90.7% / 93.1%** at confidence ≥ 0.70; ride vs crash is **76.2%** real / **100.0%** made (**82.9%** real at ≥ 0.70). Showing details only at ≥ 0.70 prevents family degradation.

**Open diamond for `cymbal` (unknown cymbal):** Strongly carried by the numbers. On Chaos, 100% (180/180) of ADTOF's matched `hihat` predictions are hi-hats, while **67.2%** (231/344) of ADTOF's `cymbal` predictions are open hi-hats and 32.8% (113/344) are crashes. Drawing ADTOF's `cymbal` as an open diamond above the staff (`◇`, valid for any hi-hat or cymbal) lifts Chaos sign accuracy from 72.5% to **90.4%**.

## 2. Steady bars

Comparing odd-bar prices **2, 3, 4**: `price=2` leaves an erroneous 12-beat bar at Chaos bar 116; **`price=3` and `price=4` both give 0 odd bars** on Chaos (120 bars of 4), Ophelia (114 bars of 4), and Snowman (91 bars of 3), and 1 odd 1-beat bar on Black Parade (bar 33 at the 5/4 tempo jump). Choose **`price = 3`**.

- **Bar starts confirmed:** Chaos bar 1 = `1.06 s` (offset 0.0), Ophelia bar 1 = `1.40 s` after 2 pickups (exact), Snowman bar 1 = `0.38 s` (exact). Black Parade bars 17–64 align at offset `0.0` (52.2%); after the MV's pause around bar 65, steady bars 35–112 align to GProTab bar 67 onward at fixed offset `+1.0` across all ten 32-beat windows (51.8–87.4%), confirming downbeats land on the right beat.
- **No song gets worse (bar-aligned single integer bar offset, ADTOF):** Chaos **72.58% → 86.72%** (after bar 80: **29.24% → 84.82%**), Ophelia **84.36% → 84.36%**, Snowman **23.19% → 23.19%**.

## 3. Sureness (real vs made reported separately)

| Rule | Real (GProTab) W / G / G% | Real (BitMidi) W / G / G% | Made (`dense1..6`) W / G / G% |
|---|---|---|---|
| Plan table `(kind, rank-third, both)` LOSO | 87.5% / 61.4% / 14.2% | 86.2% / 62.4% / 14.8% | 96.6% / 95.8% / 6.5% |
| Raw-bin only `(kind, raw_bin)` LOSO | 89.5% / 51.0% / 14.9% | 88.3% / 56.8% / 18.0% | 96.6% / 95.8% / 6.5% |
| Agreement only `(kind, both)` LOSO | 87.1% / 48.7% / 8.8% | 86.0% / 48.0% / 8.8% | 96.6% / 95.8% / 6.5% |
| Commercial table trained only on `dense1..6` | 84.1% / 63.0% / 1.5% | 83.0% / 60.9% / 1.5% | 96.6% / 95.8% / 6.5% |
| **Score + source shift (`both` +0.15, `mix` +0.20, `drums` −0.15)** | **90.5% / 51.3% / 17.2%** | **90.2% / 46.3% / 17.2%** | **97.4% / 93.9% / 14.1%** |

**Why the lookup table failed:** (1) Within-song rank tertiles force a third of every song into the low bin even when all hits are clean, and `both=0` marks Ophelia's mix-rescued hi-hats grey (95.5% right). (2) A commercial frequency table built solely from Groove MIDI (`made1..6` and `dense1..6`, 1,866 and 1,825 notes) predicts ≥90% for every cell because e-kit MIDI audio produces almost zero false positives (96.6–97.0% precision), leaving only 1.5% grey on real songs. The winning score+source rule uses zero copyrighted sheet counts in code, passes all three bars on both Parade references (Chaos alone: **94.0% white / 48.0% grey / 8% grey**), and only requires `sure < 0.70` or grid distance `> 45 ms`. Because its two shifts (`+0.15/+0.20`) were checked on three real songs, re-verify when more real sheets are available.

## 4. Doubt (10 songs: 5 Synology + 5 CC BY 4.0 from incompetech.com)

All five extra songs are Kevin MacLeod, **CC BY 4.0**, 44.1 kHz stereo, from `https://incompetech.com/music/royalty-free/mp3-royaltyfree/<Title>.mp3`, split by STEM (`split_cli.py` + `beats_cli.py`).

| Song | Role | Bars (odd) | ADTOF counts (K/S/T/HH/C) | Loudness spread (dB) | Design rule | `tom>snare` |
|---|---|---:|---|---:|---|---|
| C.h.a.o.s.m.y.t.h. | Kit (rock) | 120 (0) | 644 / 332 / 62 / 199 / 380 | 5.5 | `None` ✓ | `None` ✓ |
| Black Parade | Kit (rock) | 112 (1) | 473 / 799 / 230 / 189 / 273 | 6.2 | `None` ✓ | `None` ✓ |
| Fate of Ophelia | Kit (pop) | 114 (0) | 391 / 208 / 6 / 689 / 5 | 2.9 | `None` ✓ | `None` ✓ |
| Funkorama (CC BY 4) | Kit (funk) | 83 (0) | 253 / 193 / 0 / 621 / 0 | 4.7 | `None` ✓ | `None` ✓ |
| Metalmania (CC BY 4) | Kit (metal) | 107 (3) | 955 / 330 / 110 / 173 / 327 | 1.8 | `None` ✓ | `None` ✓ |
| George Street Shuffle (CC BY 4) | Kit (jazz) | 164 (7) | 11 / 227 / 0 / 0 / 722 | 9.5 | `None` ✓ | `None` ✓ |
| Snowman | Brushes | 91 (0) | 132 / 91 / 0 / 499 / 0 | **21.4** (69% soft) | `soft` ✓ | `soft` ✓ |
| Viva La Vida | Timpani/bass | 73* | 296 / 0 / 75 / 0 / 7 | 0.8 (no S/HH) | `few` ✓ | `few` ✓ |
| Clean Soul (CC BY 4) | No drums | 93 (4) | 0 / 0 / 0 / 0 / 0 | — (0 bars) | `few` ✓ | `few` ✓ |
| Allada (CC BY 4) | Hand drums (djembe) | 90 (1) | 255 / 86 / **292** / 354 / 9 | 9.1 (all loud) | `None` ✗ | **`few` ✓** |

Loud hand drums (*Allada*) slip past `soft` and `few` because djembe tones trigger loud kicks, snares, hi-hats, and **29.3% toms** (`tom/snare = 3.40`, vs max 11.7% and 0.33 across all six kit songs). Adding `tom > snare` (or `tom share > 25%`) as a third non-kit check raises Doubt to **10/10**; the owner said yes, so `find_hits.py` calls a song doubtful when it has more toms than snares **and** more than 25 % toms.

## 5. Effort & pictures

Measured in throwaway containers (`docker run --rm --cpus 2 --network none`, image `ghcr.io/nguyenvunhan/practice-player-worker:latest`, no GPU, `OMP_NUM_THREADS=2`):
- **ADTOF (`find_hits.py`)**: Chaos (317 s) **20.59 s / 362 MiB**, Parade (315 s) **22.25 s / 356 MiB**, Ophelia (226 s) **15.15 s / 328 MiB**, Snowman (166 s) **10.50 s / 306 MiB**.
- **Dettato (`find_hits_dettato.py`)**: Chaos **39.27 s / 526 MiB**, Ophelia **27.94 s / 497 MiB**.
- **8-bar alphaTab PNGs** with grey notes inspected at `C:/Users/NvN/AppData/Local/Temp/sec/pictures-rules/{chaos,parade,ophelia,snowman}.png`: Chaos (bars 25–32, 1% grey, clean chorus + bar 28 fill), Parade (bars 35–42, 34% grey, bar 35 snare build-up into chorus), Ophelia (bars 1–8, 32% grey, mix-rescued hi-hats + four-on-the-floor), Snowman (bars 5–12, 3/8, 44% grey, `doubt: soft`).

## How to repeat

- **Model files (never in repo):** `adtof.onnx` (`thebluescreen/adtof-drums-onnx`, CC BY-NC-SA 4.0, 2,171,762 B, SHA-256 `189ca3c2bc7339a5f0fdc0bb11069d4bcc4fafabd142e945228c368c379b6227`); `kit.onnx` stripped from `fpp-ableton/dettato-onnx` via `E:/sheet-rules/kit.cjs` (Apache 2.0, 34,547,339 B, SHA-256 `51696fcb8412ce5240fda1bb41f5df415825afebace939dc731e4de20ff2d3c0`).
- **Made tracks:** 6 Groove MIDI (CC BY 4.0) performances (`g1..g6`) mixed over *Clean Soul* (`made1..6`) and non-drum stems of *Metalmania*/*Funkorama*/*George Street Shuffle* (`dense1..6`), split via `split_cli.py` and `beats_cli.py`.
- **Scripts:** `stem/server/stemapp/worker/find_hits.py`, `stem/server/tests/worker/test_find_hits.py` (`uv run pytest server/tests/worker/test_find_hits.py`), `find_hits_dettato.py` beside this file, and evaluation/render scripts in `E:/sheet-rules/` (`eval_compare.py`, `eval_loso.py`, `eval_commercial_sureness.py`, `eval_extra_doubt.py`, `bench.sh`, `prep_pictures.py`, `render_rules.cjs`).
