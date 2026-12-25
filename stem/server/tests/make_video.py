"""A small real video for the tests."""

import subprocess

import imageio_ffmpeg


def make_video(path, codec="libx264", seconds=1, sound=None, size="320x180"):
    """A plain picture, with a sound file or a tone."""
    sound = ["-i", str(sound)] if sound else ["-f", "lavfi", "-i", f"sine=d={seconds}"]
    command = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-y", "-f", "lavfi", "-i", f"color=c=black:s={size}:d={seconds}"]
    subprocess.run([*command, *sound, "-c:v", codec, "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", str(path)], check=True)
