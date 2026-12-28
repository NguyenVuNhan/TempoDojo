"""What the NAS service and the PC worker must agree on."""

PARTS = ("vocals", "drums", "bass", "guitar", "piano", "other")
SAMPLE_RATE = 44100
# Frames in one stored piece of a part (5 seconds).
PIECE_FRAMES = 220500
# Raise this whenever the messages or files between the two change.
PROTOCOL = 4
# The oldest worker the NAS still understands. The two update at different moments, so when PROTOCOL goes up,
# this stays behind for one release. See docs/deployment.md.
OLDEST_PROTOCOL = 3
# Section tasks have their own version so updating them never stops splitting.
SECTIONS_PROTOCOL = 1


def piece_count(frames: int) -> int:
    return -(-frames // PIECE_FRAMES)


def expected_files(frames: int, has_video: bool = False) -> set[str]:
    """Every file a finished song has, as paths inside its folder."""
    files = {"beats.json", "peaks.json"}
    if has_video:
        files.add("video.mp4")
    for part in PARTS:
        for index in range(piece_count(frames)):
            files.add(f"parts/{part}/{index:04d}.flac")
            files.add(f"small/{part}/{index:04d}.m4a")
    return files
