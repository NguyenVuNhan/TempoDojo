"""The real NAS service for browser tests. Usage: run_nas.py <data_dir> <port> <setup_code> <worker_key>"""

import sys
from pathlib import Path

import uvicorn

from stemapp.nas import routes_songs
from stemapp.nas.app import build
from stemapp.nas.config import Config
from stemapp.nas.guard import WORKER_KEY
from stemapp.nas.people import fingerprint

if __name__ == "__main__":
    data, port, code, key = Path(sys.argv[1]), int(sys.argv[2]), sys.argv[3], sys.argv[4]
    web = Path(__file__).resolve().parents[2] / "web" / "dist"
    app, database, people, *_ = build(Config(data, f"http://localhost:{port}", port=port, web_dir=web))
    people._setup_code = code
    routes_songs.look_up = lambda video: None  # tests stay off the internet
    database.set(WORKER_KEY, fingerprint(key))
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning", proxy_headers=False)
