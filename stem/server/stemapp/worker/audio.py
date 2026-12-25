"""Audio decoding, FLAC piece splitting, and waveform peak computation."""

from pathlib import Path
import subprocess

import imageio_ffmpeg
import numpy as np
import soundfile as sf


CHANNELS = 2
from stemapp.shared import PIECE_FRAMES, SAMPLE_RATE
from stemapp.worker.children import OWN_GROUP

PEAKS_PER_SECOND = 50


class UnreadableAudio(Exception):
    """Raised when an input file cannot be decoded into non-empty audio."""


def decode_to_wav(src: Path, dst: Path) -> int:
    """Decode an audio file to a 44.1 kHz stereo 16-bit PCM WAV and return frame count."""
    src_path = Path(src)
    dst_path = Path(dst)
    dst_path.parent.mkdir(parents=True, exist_ok=True)

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    # -vn ignores embedded cover art streams in MP3/M4A files.
    cmd = [
        ffmpeg,
        "-v",
        "error",
        "-y",
        "-i",
        str(src_path),
        "-vn",
        "-ac",
        str(CHANNELS),
        "-ar",
        str(SAMPLE_RATE),
        "-c:a",
        "pcm_s16le",
        str(dst_path),
    ]
    result = subprocess.run(
        cmd,
        capture_output=True,
        check=False,
        timeout=20 * 60,
        **OWN_GROUP,
    )
    if result.returncode != 0:
        dst_path.unlink(missing_ok=True)
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise UnreadableAudio(detail or f"ffmpeg failed with exit code {result.returncode}")

    try:
        info = sf.info(dst_path)
    except Exception as exc:
        dst_path.unlink(missing_ok=True)
        raise UnreadableAudio("Decoded WAV could not be read.") from exc

    if info.frames <= 0:
        dst_path.unlink(missing_ok=True)
        raise UnreadableAudio("Decoded audio is empty.")

    return int(info.frames)


def write_pieces(wav: Path, out_dir: Path, frames: int) -> None:
    """Split a WAV into 220,500-frame 16-bit FLAC pieces, padded or trimmed to `frames`."""
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)

    written = 0
    index = 0
    with sf.SoundFile(Path(wav), "r") as src:
        while written < frames:
            want = min(PIECE_FRAMES, frames - written)
            chunk = src.read(want, dtype="int16", always_2d=True)
            if len(chunk) < want:
                pad = np.zeros((want - len(chunk), src.channels), dtype=np.int16)
                chunk = pad if len(chunk) == 0 else np.vstack((chunk, pad))
            sf.write(
                out_path / f"{index:04d}.flac",
                chunk,
                src.samplerate,
                format="FLAC",
                subtype="PCM_16",
            )
            written += want
            index += 1


def _raw_peaks(wav: Path) -> np.ndarray:
    """Compute unnormalized per-bucket peak amplitudes for a single WAV file."""
    chunks: list[np.ndarray] = []
    with sf.SoundFile(Path(wav), "r") as src:
        step = max(1, round(src.samplerate / PEAKS_PER_SECOND))
        block_frames = step * 1024
        while True:
            data = src.read(block_frames, dtype="float32", always_2d=True)
            if len(data) == 0:
                break
            mono_abs = np.abs(data).max(axis=1)
            full = (len(mono_abs) // step) * step
            if full > 0:
                chunks.append(mono_abs[:full].reshape(-1, step).max(axis=1))
            if full < len(mono_abs):
                chunks.append(np.array([mono_abs[full:].max()], dtype=np.float32))
    if not chunks:
        return np.empty(0, dtype=np.float32)
    return np.concatenate(chunks)


def compute_peaks(wavs: dict[str, Path]) -> dict[str, list[int]]:
    """Compute 50 Hz square-root-scaled waveform peaks (0-99) across all parts."""
    raw = {part: _raw_peaks(path) for part, path in wavs.items()}
    loudest = max((float(arr.max()) for arr in raw.values() if len(arr) > 0), default=0.0)
    if loudest == 0.0:
        return {part: [0] * len(arr) for part, arr in raw.items()}

    return {
        part: np.clip(np.rint(np.sqrt(arr / loudest) * 99.0), 0, 99).astype(int).tolist()
        for part, arr in raw.items()
    }
