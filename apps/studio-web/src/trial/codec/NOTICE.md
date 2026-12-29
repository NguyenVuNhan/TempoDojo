# Third-party codec notices (trial decoder)

This directory includes pinned copies of `dr_mp3.h` and `dr_wav.h` from
[mackron/dr_libs](https://github.com/mackron/dr_libs) at commit
`dfbebc36e7a17a0f9511798c1bd77d96f0e74413`.

- Files: `dr_mp3.h`, `dr_wav.h`, `LICENSE`
- Licence chosen: **MIT No Attribution (MIT-0)** (dual-licensed Public Domain / MIT-0, see `LICENSE`)
- Copyright: Copyright 2020 David Reid

## Reproducing `decoder.wasm`

Install Zig 0.17.1 into `E:/audio-trial/tools/zig-x86_64-windows-0.17.1` (or set `ZIG=/path/to/zig`) and run:

```sh
node apps/studio-web/src/trial/codec/build.mjs
```
