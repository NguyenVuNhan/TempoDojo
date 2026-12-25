"""The real NAS service for browser tests. Usage: run_nas.py <data_dir> <port> <setup_code> <worker_key> [<app_port> <app_key>]"""

import sys
from pathlib import Path

import uvicorn

from stemapp.nas import routes_app, routes_songs
from stemapp.nas.__main__ import app_listener
from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.guard import APP_KEY, WORKER_KEY
from stemapp.nas.people import fingerprint

if __name__ == "__main__":
    data, port, code, key = Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
    web = Path(__file__).resolve().parents[2] / "web" / "dist"
    app_port, app_key = (int(sys.argv[5]), sys.argv[6]) if len(sys.argv) > 5 else (0, "")
    config = Config(data, f"http://localhost:{port}", port=port, app_port=app_port, web_dir=web)
    parts = build(config)
    parts.people._setup_code = code
    routes_songs.look_up = routes_app.look_up = lambda video: None  # tests stay off the internet
    database = parts.database
    if app_key:
        database.set(APP_KEY, fingerprint(app_key))
    database.set(WORKER_KEY, fingerprint(key))
    with app_listener(config, parts.app_api):
        uvicorn.run(parts.app, host="127.0.0.1", port=port, log_level="warning", proxy_headers=False)
