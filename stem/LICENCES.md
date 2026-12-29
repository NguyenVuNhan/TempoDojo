# Licences of the models

> **Before TempoDojo is sold, shows adverts or charges for codes, ADTOF and its drum sheet drafts must go, and SongFormer must go or MuQ needs a licence. This also goes for anything
> trained from it.**

STEM finds the sections of a song with two models and writes the draft of the drum sheet with a third. The PC worker downloads them from their makers when it first runs. They are not in this
repository and not in the Docker images, and must stay out of both: the weights of MuQ and ADTOF may not be used commercially.

The exact files, with their addresses, versions, hashes and licences, are listed in `FINDERS` in
[`section_envs.py`](server/stemapp/worker/section_envs.py). The licences were looked up on 28 and 29 December 2026.

| Part | Used for | Code | Weights | Makers |
|---|---|---|---|---|
| [SongFormer](https://github.com/ASLP-lab/SongFormer) | The sections people see | CC BY 4.0 | [CC BY 4.0](https://huggingface.co/ASLP-lab/SongFormer) | ASLP-lab |
| [MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) | Inside SongFormer | MIT | **CC BY-NC 4.0: not for commercial use** | OpenMuQ |
| [MusicFM](https://github.com/minzwon/musicfm) | Inside SongFormer | MIT | [MIT](https://huggingface.co/minzwon/MusicFM) | Minz Won |
| [wav2vec2-conformer](https://huggingface.co/facebook/wav2vec2-conformer-rope-large-960h-ft) | One settings file that MusicFM reads | – | Apache 2.0, weights not used | Facebook |
| all-in-one-infer 3.1.0, from [All-in-one](https://github.com/mir-aidj/all-in-one) | Only the comparison | MIT | [MIT](https://huggingface.co/taejunkim/allinone) | Taejun Kim |
| [ADTOF Frame_RNN](https://github.com/MZehren/ADTOF), [converted to ONNX](https://huggingface.co/thebluescreen/adtof-drums-onnx) by thebluescreen | The draft of the drum sheet | **CC BY-NC-SA 4.0** | **CC BY-NC-SA 4.0: not for commercial use** | M. Zehren, M. Alunno, P. Bientinesi |

SongFormer's files are used unchanged. `find_songformer.py` runs its parts one after the other and with less memory.

ADTOF's file is used unchanged. `find_hits.py` runs it twice, on the drums and on the full song, and puts the two answers together.

The drum marks are STEM's own calculation and use no model.

## Before a sale

ADTOF:

1. Choose another model and add it, see below. Start some weeks earlier: the PC works through every song again.
2. Take the entry `hits.adtof` out of `FINDERS`.
3. Delete its drafts on the NAS: every row of `section_runs` whose `model` is `hits.adtof`. The corrections people made are kept in `sheet_marks` and stay.
4. Find out first what those corrections may be used for. They were made on ADTOF's drafts, and a bar called right holds its notes. Until that is clear, train nothing that will be sold with them.

SongFormer: replace it or get a licence for MuQ, and delete its rows in `section_runs` too if it goes.

## Another model for the drum sheet

1. Write a program that is called like `find_hits.py` and answers in the same form. It may name more kinds of drums, such as `hihat.open`.
2. Give it an entry in `FINDERS` with a name that starts with `hits.`, and the licence of every file.
3. Work out again what counts as sure, and repeat the checks of [the first test](docs/experiments/2026-12-29-drum-sheet/rules.md). Dettato (Apache 2.0) failed them.
4. Add it to the table above. Nothing else in STEM or the app needs to change; corrections are laid over the new drafts.
