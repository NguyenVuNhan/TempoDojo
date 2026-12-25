from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from stemapp.worker.audio import UnreadableAudio, compute_peaks, decode_to_wav, write_pieces


def dominant_hz(samples: np.ndarray, sr: int) -> float:
    spectrum = np.abs(np.fft.rfft(samples))
    freqs = np.fft.rfftfreq(len(samples), d=1.0 / sr)
    return float(freqs[int(np.argmax(spectrum))])


def test_mono_48k_becomes_stereo_44k(tmp_path: Path):
    sr_in = 48000
    t = np.arange(int(2.0 * sr_in)) / sr_in
    sine = (0.5 * np.sin(2.0 * np.pi * 440.0 * t)).astype(np.float32)
    src = tmp_path / "mono_48k.wav"
    dst = tmp_path / "decoded.wav"
    sf.write(src, sine, sr_in, subtype="PCM_16")

    frames = decode_to_wav(src, dst)
    assert abs(frames - 88200) <= 2

    data, sr = sf.read(dst, always_2d=True)
    assert sr == 44100
    assert data.shape[1] == 2
    assert abs(dominant_hz(data[:, 0], sr) - 440.0) < 2.0


def test_text_file_is_unreadable(tmp_path: Path):
    src = tmp_path / "x.mp3"
    dst = tmp_path / "out.wav"
    src.write_bytes(b"not audio")

    with pytest.raises(UnreadableAudio):
        decode_to_wav(src, dst)


def test_pieces_rejoin_exactly(tmp_path: Path):
    rng = np.random.default_rng(42)
    original = rng.integers(-32768, 32768, size=(529200, 2), dtype=np.int16)
    wav = tmp_path / "song.wav"
    out = tmp_path / "pieces"
    sf.write(wav, original, 44100, subtype="PCM_16")

    write_pieces(wav, out, frames=529200)

    pieces = sorted(out.iterdir())
    assert [p.name for p in pieces] == ["0000.flac", "0001.flac", "0002.flac"]
    rejoined = np.concatenate([sf.read(p, dtype="int16", always_2d=True)[0] for p in pieces])
    assert np.array_equal(rejoined, original)


def test_pieces_pad_to_requested_length(tmp_path: Path):
    rng = np.random.default_rng(7)
    original = rng.integers(1, 20000, size=(44100, 2), dtype=np.int16)
    wav = tmp_path / "short.wav"
    out = tmp_path / "pieces"
    sf.write(wav, original, 44100, subtype="PCM_16")

    write_pieces(wav, out, frames=50000)

    rejoined = np.concatenate(
        [sf.read(p, dtype="int16", always_2d=True)[0] for p in sorted(out.iterdir())]
    )
    assert rejoined.shape == (50000, 2)
    assert np.array_equal(rejoined[:44100], original)
    assert np.all(rejoined[44100:] == 0)


def test_pieces_trim_to_requested_length(tmp_path: Path):
    rng = np.random.default_rng(99)
    original = rng.integers(-20000, 20000, size=(44100, 2), dtype=np.int16)
    wav = tmp_path / "full.wav"
    out = tmp_path / "pieces"
    sf.write(wav, original, 44100, subtype="PCM_16")

    write_pieces(wav, out, frames=10000)

    rejoined = np.concatenate(
        [sf.read(p, dtype="int16", always_2d=True)[0] for p in sorted(out.iterdir())]
    )
    assert rejoined.shape == (10000, 2)
    assert np.array_equal(rejoined, original[:10000])


def test_peaks_length_and_scale(tmp_path: Path):
    sr = 44100
    t = np.arange(2 * sr) / sr
    tone = 0.8 * np.sin(2.0 * np.pi * 440.0 * t)
    loud = np.column_stack((tone, tone)).astype(np.float32)
    silent = np.zeros((2 * sr, 2), dtype=np.float32)

    loud_wav = tmp_path / "vocals.wav"
    silent_wav = tmp_path / "drums.wav"
    sf.write(loud_wav, loud, sr, subtype="PCM_16")
    sf.write(silent_wav, silent, sr, subtype="PCM_16")

    peaks = compute_peaks({"vocals": loud_wav, "drums": silent_wav})
    assert len(peaks["vocals"]) == 100
    assert len(peaks["drums"]) == 100
    assert max(peaks["vocals"]) == 99
    assert all(v == 0 for v in peaks["drums"])
    assert all(type(v) is int and 0 <= v <= 99 for v in peaks["vocals"])


def test_peaks_sqrt_scaling_and_all_silent(tmp_path: Path):
    sr = 44100
    t = np.arange(sr) / sr
    wave = np.sin(2.0 * np.pi * 440.0 * t)
    loud = np.column_stack((0.8 * wave, 0.8 * wave)).astype(np.float32)
    quiet = np.column_stack((0.2 * wave, 0.2 * wave)).astype(np.float32)
    silent = np.zeros((sr, 2), dtype=np.float32)

    loud_wav = tmp_path / "loud.wav"
    quiet_wav = tmp_path / "quiet.wav"
    silent_wav = tmp_path / "silent.wav"
    sf.write(loud_wav, loud, sr, subtype="PCM_16")
    sf.write(quiet_wav, quiet, sr, subtype="PCM_16")
    sf.write(silent_wav, silent, sr, subtype="PCM_16")

    peaks = compute_peaks({"loud": loud_wav, "quiet": quiet_wav})
    assert max(peaks["loud"]) == 99
    assert 48 <= max(peaks["quiet"]) <= 51

    silent_peaks = compute_peaks({"only": silent_wav})
    assert silent_peaks == {"only": [0] * 50}
