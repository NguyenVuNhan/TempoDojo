"""Downloads both models, about 800 MB, so later use needs no internet."""

from pathlib import Path

from stemapp.worker import beats_cli, split_cli
from stemapp.worker.config import load_settings


def have_models(models_dir: Path) -> bool:
    return (models_dir / split_cli.MODEL).is_file() and any((models_dir / "torch").rglob("*.ckpt"))


def main() -> None:
    models_dir = load_settings().models_dir
    print(f"Getting the models in {models_dir}. The first time takes a few minutes.")
    split_cli.load_separator(models_dir)
    beats_cli.load_tracker(models_dir)
    print("Models are ready.")


if __name__ == "__main__":
    main()
