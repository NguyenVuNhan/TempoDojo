import pytest

torch = pytest.importorskip("torch")  # GitHub's checks run without the AI packages
from beat_this.inference import split_piece

from stemapp.worker.beats_cli import BORDER, WINDOW, detect, to_beats


def test_marks_beats_close_to_a_downbeat_as_bar_starts():
    assert to_beats([0.5, 1.0, 1.5], [1.01]) == [
        {"t": 0.5, "down": False},
        {"t": 1.0, "down": True},
        {"t": 1.5, "down": False},
    ]


def test_no_beats():
    assert to_beats([], []) == []


def test_beats_without_any_downbeats():
    assert to_beats([0.5], []) == [{"t": 0.5, "down": False}]


class FakeTracker:
    """Hears a beat every 0.5 s, but goes deaf near the end of each 30 s window."""

    def __init__(self, deaf_seconds):
        self.deaf = int(deaf_seconds * 50)
        self.passes = 0

    def signal2spect(self, audio, sample_rate):
        return torch.arange(len(audio), dtype=torch.float32)[:, None]

    def spect2frames(self, spect):
        self.passes += 1
        frames = torch.full((len(spect),), -5.0)
        _, starts = split_piece(spect, WINDOW, BORDER)
        for start in reversed([int(s) for s in starts]):
            last = min(start + WINDOW - BORDER, len(spect))
            for at in range(max(0, start + BORDER), last):
                heard = at < start + WINDOW - self.deaf
                on_beat = spect[at, 0] % 25 == 0 and (spect[at, 0] > 0 or at == 0)
                frames[at] = 5.0 if heard and on_beat else -5.0
        return frames, torch.full_like(frames, -5.0)

    def frames2beats(self, beat, down):
        return [k / 50 for k in torch.nonzero(beat > 0)[:, 0].tolist()], []


def test_beats_missed_near_the_edge_of_a_window_are_found_by_moving_it():
    tracker = FakeTracker(deaf_seconds=5)
    found = [b["t"] for b in detect(tracker, [0] * 5000, 50)]
    inside = [t for t in found if 1 <= t <= 80]
    assert inside == [i / 2 for i in range(2, 161)]
    assert tracker.passes == 3


def test_a_song_without_holes_is_read_once():
    tracker = FakeTracker(deaf_seconds=0)
    detect(tracker, [0] * 5000, 50)
    assert tracker.passes == 1
