import subprocess

import imageio_ffmpeg
import numpy as np
import pytest

from stemapp.shared import PIECE_FRAMES as P
from stemapp.worker.audio import write_pieces
from stemapp.worker.small import SMALL_PAD, write_calibration, write_small_pieces
import soundfile as sf


def decode(path):
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", str(path), "-f", "s16le", "-"]
    return np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, "<i2").reshape(-1, 2)


@pytest.fixture(scope="session")
def offset(tmp_path_factory):
    path = tmp_path_factory.mktemp("cal") / "check.m4a"
    write_calibration(path)
    return int(np.abs(decode(path)[:, 0].astype(int)).argmax()) - SMALL_PAD


def round_trip(samples, tmp_path, offset):
    frames = len(samples)
    sf.write(tmp_path / "part.wav", samples, 44100, subtype="PCM_16")
    write_pieces(tmp_path / "part.wav", tmp_path / "full", frames)
    write_small_pieces(tmp_path / "full", tmp_path / "small", frames)
    files = sorted((tmp_path / "small").iterdir())
    start = offset + SMALL_PAD
    back = np.concatenate([decode(f)[start : start + P] for f in files])
    assert len(back) >= frames
    return back[:frames], files


def ratio(wanted, got):
    wanted, got = wanted.astype(float), got.astype(float)
    return 10 * np.log10((wanted**2).sum() / ((got - wanted) ** 2).sum())


def sine(frames):
    wave = (12000 * np.sin(2 * np.pi * 440 * np.arange(frames) / 44100)).astype(np.int16)
    return np.column_stack((wave, wave))


def test_pieces_line_up(tmp_path, offset):
    samples = np.zeros((2 * P + 1000, 2), dtype=np.int16)
    noise = np.random.default_rng(1).integers(-12000, 12000, (400, 2), dtype=np.int16)
    starts = (1000, P - 300, P + 5000, 2 * P + 200)
    for at in starts:
        samples[at : at + 400] = noise
    back, files = round_trip(samples, tmp_path, offset)
    assert [f.name for f in files] == ["0000.m4a", "0001.m4a", "0002.m4a"]
    for at in starts:
        scores = {
            shift: float((back[at + shift : at + shift + 400].astype(float) * noise).sum()) for shift in range(-5, 6)
        }
        assert abs(max(scores, key=scores.get)) <= 1


def test_no_gap_at_joins(tmp_path, offset):
    samples = sine(3 * P)
    back, _ = round_trip(samples, tmp_path, offset)
    # Real music comes back at about 20 dB anywhere in these files.
    for join in (P, 2 * P):
        assert ratio(samples[join - 300 : join + 300], back[join - 300 : join + 300]) > 30


def test_a_song_shorter_than_one_piece(tmp_path, offset):
    samples = sine(10_000)
    back, files = round_trip(samples, tmp_path, offset)
    assert len(files) == 1
    assert ratio(samples[1000:9000], back[1000:9000]) > 25


def test_a_last_piece_shorter_than_the_extra_audio(tmp_path, offset):
    samples = sine(P + 500)
    back, files = round_trip(samples, tmp_path, offset)
    assert len(files) == 2
    assert ratio(samples[P - 300 : P + 300], back[P - 300 : P + 300]) > 20


def test_silence_stays_silent(tmp_path, offset):
    back, _ = round_trip(np.zeros((30_000, 2), dtype=np.int16), tmp_path, offset)
    assert np.abs(back).max() == 0
