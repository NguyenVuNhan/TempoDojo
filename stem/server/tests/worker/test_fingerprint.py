import subprocess

import imageio_ffmpeg
import numpy as np
import pytest
import soundfile as sf

from stemapp.worker.audio import decode_to_wav
from stemapp.worker.fingerprint import difference, fingerprint, same, shift

RATE = 44100
SECONDS = 40


def band(seed, seconds=SECONDS):
    """A made-up band: chords and drums that change all the time, as (chords, drums)."""
    pick = np.random.default_rng(seed)
    beat = RATE // 2
    time = np.arange(beat) / RATE
    chords, drums = [], []
    for _ in range(seconds * 2):
        notes = 110 * 2 ** (pick.integers(0, 40, 4) / 12)
        chords.append(sum(np.sin(2 * np.pi * note * h * time) / h for note in notes for h in (1, 2, 3, 5, 8)))
        drums.append(pick.normal(size=beat) * np.exp(-time * pick.uniform(8, 40)) * pick.uniform(1, 6))
    return np.concatenate(chords) * 0.03, np.concatenate(drums) * 0.02


@pytest.fixture(scope="module")
def prints(tmp_path_factory):
    folder = tmp_path_factory.mktemp("prints")

    def of(sound, name, *options):
        wav = folder / f"{name}.wav"
        sf.write(wav, np.column_stack((sound, sound)), RATE)
        if options:
            other = folder / f"{name}.m4a"
            command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-i", str(wav), *options, str(other)]
            subprocess.run(command, check=True, stdin=subprocess.DEVNULL)
            decode_to_wav(other, wav)
        return fingerprint(wav)

    chords, drums = band(1)
    song = chords + drums
    late = np.concatenate((np.zeros(int(3.03 * RATE)), song * 0.4))
    faster = np.interp(np.arange(0, len(song), 1.02), np.arange(len(song)), song)
    return {
        "song": of(song, "song"),
        "compressed": of(song, "compressed", "-b:a", "128k"),
        "late and quiet": of(late, "late", "-b:a", "128k"),
        "cut": of(song[int(5.77 * RATE) :], "cut"),
        "no drums": of(chords, "chords"),
        "faster": of(faster, "faster"),
        "another": of(sum(band(2)), "another"),
        "silence": of(song * 0, "silence"),
        "first half": of(song[: len(song) // 2], "half"),
        "nothing": of(song[:100], "nothing"),
    }


@pytest.mark.parametrize("copy", ["song", "compressed", "late and quiet", "cut"])
def test_the_same_recording_in_another_file(prints, copy):
    assert same(prints["song"], prints[copy])
    assert same(prints[copy], prints["song"])


@pytest.mark.parametrize("other", ["no drums", "faster", "another", "silence", "first half", "nothing"])
def test_something_else(prints, other):
    assert difference(prints["song"], prints[other]) > 0.1
    assert not same(prints[other], prints["song"])


@pytest.mark.parametrize(("copy", "later"), [("song", 0), ("compressed", 0), ("late and quiet", 3.03), ("cut", -5.77)])
def test_how_much_later_the_same_moment_is(prints, copy, later):
    """Added to a time in the song, it gives the time in the copy."""
    assert shift(prints[copy], prints["song"]) == pytest.approx(later, abs=0.02)
    assert shift(prints["song"], prints[copy]) == pytest.approx(-later, abs=0.02)
