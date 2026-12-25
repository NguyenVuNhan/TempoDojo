"""Build a worker-only ZIP from committed files. Run python -m deploy.package worker.zip."""

import argparse
import subprocess
from pathlib import Path

from deploy.release import PROJECT_FILES


def package(path: Path) -> str:
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip()
    # Only committed Python files directly in the worker's folder, so nothing private can slip in. Git records the commit ID in the ZIP comment, independent of local edits.
    subprocess.run(["git", "archive", "--format=zip", "-o", str(path), commit, "--",
                    *PROJECT_FILES, ":(glob)server/stemapp/worker/*.py"], check=True)
    return commit


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    print(package(parser.parse_args().path))
