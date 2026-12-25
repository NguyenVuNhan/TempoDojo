"""Usage: python -m stemapp.nas [new-worker-key | new-report-key | owner-link]"""

import logging
import secrets
import shutil
import sys
import tempfile
import threading
import time
from pathlib import Path

import uvicorn

from stemapp.nas.app import Parts, build
from stemapp.nas.config import Config, load_config
from stemapp.nas.db import Database
from stemapp.nas.deployment import designated, leadership
from stemapp.nas.guard import REPORT_KEY, WORKER_KEY
from stemapp.nas.people import DAY, People, fingerprint

logger = logging.getLogger("stemapp.nas")


def new_worker_key(database: Database, name: str = WORKER_KEY) -> str:
    key = secrets.token_urlsafe(32)
    database.set(name, fingerprint(key))
    return key


def maintain(config: Config, parts: Parts, stop: threading.Event) -> None:
    if config.slot:
        parts.queue.recover()
    parts.queue.coordinator = True
    try:
        backup = ingest = 0
        while not stop.is_set() and designated(config):
            now = time.monotonic()
            parts.queue.check_silence(background=True)
            if now >= backup:
                try:
                    parts.database.back_up()
                    backup = now + DAY
                except Exception:
                    logger.exception("The daily copy of the database failed")
                    backup = now + 60
            if now >= ingest and designated(config):
                try:
                    parts.importer.run()
                except Exception:
                    logger.exception("Taking in songs failed")
                ingest = now + 60
            stop.wait(1)
    finally:
        parts.queue.coordinator = False


def coordinate(config: Config, parts: Parts, stop: threading.Event) -> None:
    # Run maintenance synchronously under the lease. A slow import must finish
    # before the next slot can take over or the database can be closed.
    while not stop.is_set():
        try:
            with leadership(config) as owner:
                if owner:
                    maintain(config, parts, stop)
        except Exception:
            logger.exception("NAS maintenance failed")
        stop.wait(1)


def upload_dir(config: Config) -> Path:
    # Each slot can be draining a large request while the other starts.
    uploads = config.data_dir / "uploads" / (config.slot or "local")
    shutil.rmtree(uploads, ignore_errors=True)
    uploads.mkdir(parents=True)
    return uploads


def main() -> None:
    config = load_config()
    command = sys.argv[1] if len(sys.argv) > 1 else "serve"
    if command in ("new-worker-key", "new-report-key"):
        name = WORKER_KEY if command == "new-worker-key" else REPORT_KEY
        print(new_worker_key(Database(config.data_dir / "app.db", initialize=not config.slot), name))
        return
    if command == "owner-link":
        people = People(Database(config.data_dir / "app.db", initialize=not config.slot))
        owner = next((p for p in people.everyone() if p["owner"]), None)
        print(f"{config.address}/#/join/{people.new_link(owner['id'])}" if owner else "There is no owner yet.")
        return
    if command != "serve":
        raise SystemExit(__doc__)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    # Uploads wait here, not in /tmp, which on the NAS is memory.
    parts = build(config)
    app, database, people, _, _ = parts
    tempfile.tempdir = str(upload_dir(config))
    code = people.setup_code()
    if code:
        logger.info("Open %s and set up the app with this code: %s", config.address, code)
    stop = threading.Event()
    maintenance = threading.Thread(target=coordinate, args=(config, parts, stop))
    maintenance.start()
    try:
        # Who is calling is worked out in guard.py, so uvicorn must not guess as well.
        uvicorn.run(
            app, host=config.host, port=config.port, proxy_headers=False, server_header=False, access_log=False,
            timeout_keep_alive=75,
        )
    finally:
        stop.set()
        maintenance.join()
        database.close()


if __name__ == "__main__":
    main()
