"""Finds the sections of one song with SongFormer (C), in its own environment (stem/sections/songformer).

Usage: python find_songformer.py <parts folder> <out.json> <models folder> <cuda|cpu> <limit in MiB>

The parts folder holds vocals/0000.flac and so on; the model hears their sum. Exit code 0 is done,
3 is out of memory, anything else is broken. out.json is {"raw", "seconds", "peakMiB"}: peakMiB is
the graphics memory PyTorch reserved at most, or on the processor the most normal memory used.

MuQ's weights are CC BY-NC 4.0: before TempoDojo is sold, shows adverts or charges for codes,
SongFormer must go or MuQ needs a licence. This also goes for anything trained from it.

Only one model is on the card at a time: MuQ, then MusicFM, each in half precision with only their
first 10 layers, then SongFormer's own part in full precision. Windows of 420 s as in SongFormer's app.py.
"""

from __future__ import annotations

import gc
import json
import math
import os
import resource
import sys
import time
import types
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    import torch
    from transformers.models.wav2vec2_conformer.modeling_wav2vec2_conformer import (
        Wav2Vec2ConformerEncoder,
        Wav2Vec2ConformerSelfAttention,
    )

START = time.perf_counter()
os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", TORCH_FORCE_WEIGHTS_ONLY_LOAD="1")

import numpy as np  # noqa: E402
import soundfile as sf  # noqa: E402

PARTS = ["vocals", "drums", "bass", "guitar", "piano", "other"]
RATE = 24000
WINDOW = 420  # seconds, TIME_DUR in app.py; the hop is the same
PIECE = 30  # seconds
LAYER = 10  # app.py uses hidden_states[10]: the output of the first 10 layers
FRAME_RATE = 8.333  # AFTER_DOWNSAMPLING_FRAME_RATES in app.py
DATASET_LABEL = "SongForm-HX-8Class"
DATASET_IDS = [5]
CLASSES = 128
BLOCK = 128  # queries per attention block
OUT_OF_MEMORY = 3


def log(*items: object) -> None:
    print(f"{time.perf_counter() - START:7.1f}s", *items, file=sys.stderr, flush=True)


def peak_rss_mib() -> int:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024)


def read_mix(parts: Path) -> tuple[np.ndarray, int]:
    total: np.ndarray | None = None
    rate = 0
    for name in PARTS:
        chunks = []
        files = sorted((parts / name).glob("*.flac"))
        if not files:
            raise FileNotFoundError(f"no pieces in {parts / name}")
        for index, file in enumerate(files):
            if int(file.stem) != index:
                raise ValueError(f"piece {file.name} is out of order")
            data, file_rate = sf.read(file, dtype="float32", always_2d=True)
            if rate and file_rate != rate:
                raise ValueError("the pieces have different sample rates")
            rate = file_rate
            chunks.append(data.mean(axis=1))
        wave = np.concatenate(chunks)
        if total is None:
            total = wave
        else:
            if len(wave) > len(total):
                total = np.pad(total, (0, len(wave) - len(total)))
            total[: len(wave)] += wave
    assert total is not None
    return total, rate


def bound_attention_memory(torch_module: types.ModuleType) -> None:
    """Attention in blocks of queries. Every query still sees all keys and values."""
    from transformers.models.wav2vec2_conformer import modeling_wav2vec2_conformer as conformer

    original = conformer.Wav2Vec2ConformerSelfAttention.forward

    def forward(
        self: Wav2Vec2ConformerSelfAttention,
        hidden_states: torch.Tensor,
        attention_mask: torch.Tensor | None = None,
        relative_position_embeddings: torch.Tensor | None = None,
        output_attentions: bool = False,
    ) -> tuple[torch.Tensor, torch.Tensor | None]:
        if (hidden_states.size(1) <= 800 or output_attentions or self.training
                or self.position_embeddings_type != "rotary"):
            return original(self, hidden_states, attention_mask, relative_position_embeddings, output_attentions)
        b, n, d = hidden_states.shape

        def heads(x: torch.Tensor) -> torch.Tensor:
            return x.view(b, n, self.num_heads, self.head_size).transpose(1, 2)

        rotated = self._apply_rotary_embedding(hidden_states, relative_position_embeddings)
        q, k, v = heads(self.linear_q(rotated)), heads(self.linear_k(rotated)), heads(self.linear_v(hidden_states))
        chunks = []
        for i in range(0, n, BLOCK):
            score = q[:, :, i:i + BLOCK] @ k.transpose(-1, -2) / self.head_size**0.5
            if attention_mask is not None:
                score += attention_mask if attention_mask.size(-2) == 1 else attention_mask[..., i:i + BLOCK, :]
            chunks.append(score.softmax(-1) @ v)
        out = torch_module.cat(chunks, dim=2).transpose(1, 2).reshape(b, n, d)
        return self.linear_out(out), None

    conformer.Wav2Vec2ConformerSelfAttention.forward = forward


def first_layers(encoder: Wav2Vec2ConformerEncoder) -> None:
    """Keep the layers before LAYER. The last hidden state is then the one app.py takes."""
    import torch

    encoder.layers = encoder.layers[:LAYER]
    encoder.layer_norm = torch.nn.Identity()


def windows(length: int) -> list[int]:
    """Window starts in seconds. app.py loops forever when at most 1024 samples remain; this ends there."""
    starts = []
    i = 0
    while True:
        start, end = i * RATE, min((i + WINDOW) * RATE, length)
        if start >= length or end - start <= 1024:
            return starts
        starts.append(i)
        i += WINDOW


def pieces(i: int, length: int) -> list[tuple[int, int]]:
    out = []
    for second in range(i, i + WINDOW, PIECE):
        start = second * RATE
        end = min((second + PIECE) * RATE, length, (i + WINDOW) * RATE)
        if start >= length:
            break
        if end - start <= 1024:
            continue
        out.append((start, end))
    return out


def embed(
    model_call: Callable[[torch.Tensor], torch.Tensor],
    audio: torch.Tensor,
    length: int,
    starts: list[int],
    device: torch.device,
) -> list[tuple[torch.Tensor, torch.Tensor]]:
    """Per window: the 30 s pieces joined, and the whole window, on the processor in float32."""
    import torch

    out = []
    for i in starts:
        whole = audio[i * RATE:min((i + WINDOW) * RATE, length)].to(device)
        long = model_call(whole[None]).float().cpu()
        del whole
        short = []
        for start, end in pieces(i, length):
            short.append(model_call(audio[start:end].to(device)[None]).float().cpu())
        out.append((torch.cat(short, dim=1), long))
        log("window", i, "embedded")
    return out


def release(device: torch.device) -> None:
    import torch

    gc.collect()
    if device.type == "cuda":
        torch.cuda.empty_cache()


def find(parts: Path, models: Path, device_name: str, limit_mib: int) -> tuple[list[dict[str, float | str]], int]:
    import scipy
    import torch

    scipy.inf = np.inf  # app.py's patch for msaf
    msaf = types.ModuleType("msaf")
    msaf_eval = types.ModuleType("msaf.eval")
    msaf_eval.compute_results = None
    sys.modules.update({"msaf": msaf, "msaf.eval": msaf_eval})
    source = models / "SongFormer" / "src"
    sys.path[:0] = [str(source / "SongFormer"), str(source / "third_party")]

    device = torch.device("cuda:0" if device_name == "cuda" else "cpu")
    if device.type == "cuda":
        total = torch.cuda.get_device_properties(device).total_memory
        torch.cuda.set_per_process_memory_fraction(min(1.0, limit_mib * 2**20 / total), device)
    bound_attention_memory(torch)

    wave, rate = read_mix(parts)
    log("read", len(wave) / rate, "s at", rate, "Hz")
    import librosa

    audio = torch.from_numpy(librosa.resample(wave, orig_sr=rate, target_sr=RATE))
    del wave
    length = audio.shape[-1]
    starts = windows(length)

    def prepare(model: torch.nn.Module, conv: torch.nn.Module) -> None:
        model.half()
        # The mel spectrogram stays in float32. The half layers start after it.
        conv.register_forward_pre_hook(lambda _module, args: (args[0].half(),) + args[1:])
        model.to(device).eval()

    with torch.inference_mode():
        from muq import MuQ

        muq = MuQ.from_pretrained(str(models / "MuQ-large-msd-iter"))
        first_layers(muq.model.conformer)
        prepare(muq, muq.model.conv)
        muq.model.preprocessor_melspec_2048.to(device)
        log("MuQ loaded")
        muq_out = embed(lambda x: muq(x, output_hidden_states=True)["hidden_states"][LAYER], audio, length, starts, device)
        del muq
        release(device)

        from musicfm.model.musicfm_25hz import MusicFM25Hz

        here = os.getcwd()
        os.chdir(models)  # MusicFM reads facebook/wav2vec2-conformer-rope-large-960h-ft/config.json from here
        try:
            musicfm = MusicFM25Hz(is_flash=False, stat_path=str(models / "MusicFM" / "msd_stats.json"),
                                  model_path=str(models / "MusicFM" / "pretrained_msd.pt"))
        finally:
            os.chdir(here)
        first_layers(musicfm.conformer)
        prepare(musicfm, musicfm.conv)
        musicfm.preprocessor_melspec_2048.float()
        log("MusicFM loaded")
        musicfm_out = embed(lambda x: musicfm.get_predictions(x)[1][LAYER], audio, length, starts, device)
        del musicfm
        release(device)

        from dataset.label2id import DATASET_ID_ALLOWED_LABEL_IDS, DATASET_LABEL_TO_DATASET_ID
        from ema_pytorch import EMA
        from models.SongFormer import Model
        from omegaconf import OmegaConf
        from postprocessing.functional import postprocess_functional_structure
        from safetensors.torch import load_file

        hp = OmegaConf.load(source / "SongFormer" / "configs" / "SongFormer.yaml")
        msa = Model(hp)
        ema = EMA(msa, include_online_model=False)
        ema.load_state_dict(load_file(str(models / "SongFormer.safetensors"), device="cpu"))
        msa.load_state_dict(ema.ema_model.state_dict())
        del ema
        msa.to(device).eval()
        log("SongFormer loaded")

        mask = np.ones(CLASSES, dtype=bool)
        mask[DATASET_ID_ALLOWED_LABEL_IDS[DATASET_LABEL_TO_DATASET_ID[DATASET_LABEL]]] = False
        mask_t = torch.from_numpy(mask).to(device)[None, None]
        dataset_ids = torch.tensor(DATASET_IDS, dtype=torch.long, device=device)
        total_frames = math.ceil(((length // RATE) // WINDOW * WINDOW + WINDOW) * FRAME_RATE)
        function = np.zeros([total_frames, CLASSES])
        function_n = np.zeros([total_frames, CLASSES])
        boundary = np.zeros([total_frames])
        boundary_n = np.zeros([total_frames])
        frames = 0
        for i, (muq_short, muq_long), (fm_short, fm_long) in zip(starts, muq_out, musicfm_out):
            embeddings = [fm_short, muq_short, fm_long, muq_long]
            shortest = min(x.shape[1] for x in embeddings)
            embd = torch.cat([x[:, :shortest] for x in embeddings], dim=-1).to(device)
            _, chunk = msa.infer(input_embeddings=embd, dataset_ids=dataset_ids, label_id_masks=mask_t, with_logits=True)
            first = int(i * FRAME_RATE)
            last = first + min(math.ceil(WINDOW * FRAME_RATE), chunk["boundary_logits"][0].shape[0])
            function[first:last] += chunk["function_logits"][0].detach().cpu().numpy()
            boundary[first:last] = chunk["boundary_logits"][0].detach().cpu().numpy()
            function_n[first:last] += 1
            boundary_n[first:last] += 1
            frames += last - first
        function /= np.maximum(function_n, 1)
        boundary /= np.maximum(boundary_n, 1)
        logits = {"function_logits": torch.from_numpy(function[:frames])[None],
                  "boundary_logits": torch.from_numpy(boundary[:frames])[None]}
        found = postprocess_functional_structure(logits, hp)

    raw = [dict(start=float(t), end=float(u), label=str(label)) for (t, label), (u, _) in zip(found, found[1:])]
    if device.type == "cuda":
        reserved = round(torch.cuda.max_memory_reserved(device) / 2**20)
        log("peak reserved MiB", reserved, "allocated MiB", round(torch.cuda.max_memory_allocated(device) / 2**20))
    else:
        reserved = peak_rss_mib()
    log("peak normal memory MiB", peak_rss_mib())
    return raw, reserved


def out_of_memory(error: BaseException) -> bool:
    import torch

    if isinstance(error, (MemoryError, torch.OutOfMemoryError)):
        return True
    return isinstance(error, RuntimeError) and (
        "out of memory" in str(error) or "can't allocate memory" in str(error))


def main() -> int:
    parts, out, models = (Path(arg) for arg in sys.argv[1:4])
    device, limit = sys.argv[4], int(sys.argv[5])
    if device not in ("cuda", "cpu"):
        raise SystemExit(f"unknown device {device}")
    try:
        raw, peak = find(parts, models.resolve(), device, limit)
    except BaseException as error:  # noqa: BLE001 - the exit code tells the worker what happened
        if out_of_memory(error):
            import torch

            if device == "cuda" and torch.cuda.is_initialized():
                log("peak reserved MiB", round(torch.cuda.max_memory_reserved() / 2**20))
            log("peak normal memory MiB", peak_rss_mib())
            log("out of memory:", error)
            return OUT_OF_MEMORY
        raise
    result = {"raw": {"segments": raw}, "seconds": round(time.perf_counter() - START, 2), "peakMiB": peak}
    temporary = out.with_name(out.name + ".part")
    temporary.write_text(json.dumps(result, allow_nan=False), "utf8")
    temporary.replace(out)
    log("done,", len(raw), "sections")
    return 0


if __name__ == "__main__":
    sys.exit(main())
