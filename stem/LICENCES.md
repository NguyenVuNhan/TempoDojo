# Licences of the section models

> **Before TempoDojo is sold, shows adverts or charges for codes, SongFormer must go or MuQ needs a licence. This also goes for anything
> trained from it.**

STEM finds the sections of a song with two models. The PC worker downloads them from their makers when it first runs. They are not in this
repository and not in the Docker images, and must stay out of both: MuQ's weights may not be passed on for commercial use.

The exact files, with their addresses, versions, hashes and licences, are listed in `FINDERS` in
[`section_envs.py`](server/stemapp/worker/section_envs.py). The licences were looked up on 28 December 2026.

| Part | Used for | Code | Weights | Makers |
|---|---|---|---|---|
| [SongFormer](https://github.com/ASLP-lab/SongFormer) | The sections people see | CC BY 4.0 | [CC BY 4.0](https://huggingface.co/ASLP-lab/SongFormer) | ASLP-lab |
| [MuQ](https://huggingface.co/OpenMuQ/MuQ-large-msd-iter) | Inside SongFormer | MIT | **CC BY-NC 4.0: not for commercial use** | OpenMuQ |
| [MusicFM](https://github.com/minzwon/musicfm) | Inside SongFormer | MIT | [MIT](https://huggingface.co/minzwon/MusicFM) | Minz Won |
| [wav2vec2-conformer](https://huggingface.co/facebook/wav2vec2-conformer-rope-large-960h-ft) | One settings file that MusicFM reads | – | Apache 2.0, weights not used | Facebook |
| all-in-one-infer 3.1.0, from [All-in-one](https://github.com/mir-aidj/all-in-one) | Only the comparison | MIT | [MIT](https://huggingface.co/taejunkim/allinone) | Taejun Kim |

SongFormer's files are used unchanged. `find_songformer.py` runs its parts one after the other and with less memory.

The drum marks are STEM's own calculation and use no model.
