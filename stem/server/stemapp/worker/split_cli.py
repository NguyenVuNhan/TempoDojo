"""Splits one WAV into six parts. Usage: python -m stemapp.worker.split_cli <wav> <out_dir> <models_dir>

Runs as its own process so the graphics memory is freed afterwards. Progress
appears on stderr as the library's own progress bar.
"""

import contextlib
import logging
import os
import shutil
import sys
from pathlib import Path

import imageio_ffmpeg

from stemapp.shared import PARTS

MODEL = "BS-Roformer-SW.ckpt"


def provide_ffmpeg(models_dir: Path) -> None:
    """The splitter runs a program called "ffmpeg", so give it one without a system install."""
    program = models_dir / "bin" / ("ffmpeg.exe" if os.name == "nt" else "ffmpeg")
    if not program.exists():
        program.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(imageio_ffmpeg.get_ffmpeg_exe(), program)
    os.environ["PATH"] = f"{program.parent}{os.pathsep}{os.environ['PATH']}"


def load_separator(models_dir: Path, out_dir: Path | None = None):
    from audio_separator.separator import Separator

    models_dir.mkdir(parents=True, exist_ok=True)
    provide_ffmpeg(models_dir)
    separator = Separator(
        log_level=logging.WARNING,
        model_file_dir=str(models_dir),
        output_dir=str(out_dir) if out_dir else None,
        output_format="WAV",
        normalization_threshold=1.0,
    )
    # Hide the download bar, which would otherwise be read as splitting progress.
    with open(os.devnull, "w") as quiet, contextlib.redirect_stderr(quiet):
        separator.load_model(model_filename=MODEL)
    return separator


def main() -> None:
    wav, out_dir, models_dir = (Path(arg) for arg in sys.argv[1:4])
    separator = load_separator(models_dir, out_dir)
    separator.separate(str(wav), {part.capitalize(): part for part in PARTS})


if __name__ == "__main__":
    main()
