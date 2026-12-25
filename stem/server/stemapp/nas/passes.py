"""Activation codes, and the passes that devices get for them. The owner's own sign-in is in people.py."""

import hashlib
import hmac
import logging
import re
import secrets
import sqlite3
import time
from collections.abc import Callable

from stemapp.nas.db import Database
from stemapp.nas.people import Person, Refused, _Guesses, _network, fingerprint

logger = logging.getLogger(__name__)

MOST_DEVICES = 5
SIGNING_KEY = "pass_key"
# Without I, L, O and U, so that a code can be read out and typed. 16 of these are 80 random bits.
_LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_LOOKALIKES = str.maketrans("OIL", "011")
_USED_EVERY = 3600


def _tidy_code(code: str) -> str:
    return re.sub(r"[^0-9A-Z]", "", code[:100].upper()).translate(_LOOKALIKES)


def _tidy_label(label: str) -> str:
    label = " ".join(label[:200].split())
    return "".join(letter for letter in label if letter.isprintable())[:60] or "Device"


class WrongCode(Refused):
    def __init__(self) -> None:
        super().__init__("That code isn't right, or it was switched off.")


class DevicesFull(Refused):
    def __init__(self) -> None:
        super().__init__(f"This code is already used on {MOST_DEVICES} devices. Ask for one to be removed.")


class Passes:
    def __init__(self, database: Database, now: Callable[[], float] = time.time) -> None:
        self._database = database
        self._now = now
        self._guesses = _Guesses(now)

    # For the owner

    def new_code(self, person_id: int) -> str:
        """Ends the code before it, and every device that used it."""
        letters = "".join(secrets.choice(_LETTERS) for _ in range(16))
        with self._database.use() as db:
            self._must_exist(db, person_id)
            db.execute("DELETE FROM passes WHERE person_id = ?", (person_id,))
            db.execute(
                "INSERT OR REPLACE INTO codes (person_id, secret, made) VALUES (?, ?, ?)",
                (person_id, fingerprint(letters), self._now()),
            )
        logger.info("New code for person %d; their devices are signed out", person_id)
        return "-".join(letters[start : start + 4] for start in range(0, 16, 4))

    def switch(self, person_id: int, off: bool) -> None:
        with self._database.use() as db:
            self._must_exist(db, person_id)
            db.execute("UPDATE people SET off = ? WHERE id = ?", (int(off), person_id))
        logger.info("Person %d is switched %s", person_id, "off" if off else "on")

    def devices(self, person_id: int) -> list[dict]:
        with self._database.read() as db:
            rows = db.execute(
                "SELECT id, label, made, last_used FROM passes WHERE person_id = ? ORDER BY last_used DESC, id DESC",
                (person_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def counts(self) -> dict[int, tuple[bool, int]]:
        """For each person with a code: that they have one, and on how many devices."""
        with self._database.read() as db:
            rows = db.execute(
                "SELECT c.person_id, COUNT(d.id) AS devices FROM codes c"
                " LEFT JOIN passes d ON d.person_id = c.person_id GROUP BY c.person_id"
            ).fetchall()
        return {row["person_id"]: (True, row["devices"]) for row in rows}

    def remove_device(self, person_id: int, device_id: int) -> None:
        with self._database.use() as db:
            if not db.execute("DELETE FROM passes WHERE id = ? AND person_id = ?", (device_id, person_id)).rowcount:
                raise KeyError(device_id)

    # For the devices

    def activate(self, code: str, label: str, address: str) -> tuple[Person, str]:
        here = _network(address)
        self._guesses.begin(here, address, None)
        with self._database.use() as db:
            row = db.execute(
                "SELECT p.id, p.name, p.owner FROM codes c JOIN people p ON p.id = c.person_id"
                " WHERE c.secret = ? AND p.off = 0",
                (fingerprint(_tidy_code(code)),),
            ).fetchone()
            if row is None:
                logger.warning("Wrong activation code from %s", address)
                raise WrongCode
            self._guesses.worked(here, address, None)
            person = Person(row["id"], row["name"], bool(row["owner"]))
            used = db.execute("SELECT COUNT(*) AS n FROM passes WHERE person_id = ?", (person.id,)).fetchone()["n"]
            if used >= MOST_DEVICES:
                raise DevicesFull
            unsigned = f"v1.{secrets.token_urlsafe(32)}"
            device_pass = f"{unsigned}.{self._sign(unsigned)}"
            db.execute(
                "INSERT INTO passes (secret, person_id, label, made, last_used) VALUES (?, ?, ?, ?, ?)",
                (fingerprint(device_pass), person.id, _tidy_label(label), self._now(), self._now()),
            )
        logger.info("%r activated a device", person.name)
        return person, device_pass

    def who(self, device_pass: str) -> Person | None:
        unsigned, _, signature = device_pass.rpartition(".")
        if not unsigned.startswith("v1.") or not hmac.compare_digest(self._sign(unsigned).encode(), signature.encode()):
            return None
        secret = fingerprint(device_pass)
        with self._database.read() as db:
            row = db.execute(
                "SELECT d.last_used, p.id, p.name, p.owner FROM passes d JOIN people p ON p.id = d.person_id"
                " WHERE d.secret = ? AND p.off = 0",
                (secret,),
            ).fetchone()
        if row is None:
            return None
        now = self._now()
        if now - row["last_used"] > _USED_EVERY:
            try:
                with self._database.use() as db:
                    db.execute("UPDATE passes SET last_used = ? WHERE secret = ?", (now, secret))
            except sqlite3.Error:
                logger.exception("Can't write to the database")  # no reason to stop the music
        return Person(row["id"], row["name"], bool(row["owner"]))

    def deactivate(self, device_pass: str) -> None:
        with self._database.use() as db:
            db.execute("DELETE FROM passes WHERE secret = ?", (fingerprint(device_pass),))

    def signing_key(self) -> str:
        """Lets Cloudflare turn away made-up passes by itself. Only the table says which passes still count."""
        key = self._database.get(SIGNING_KEY)
        if key is None:
            with self._database.use() as db:
                db.execute("INSERT OR IGNORE INTO meta VALUES (?, ?)", (SIGNING_KEY, secrets.token_urlsafe(32)))
            key = self._database.get(SIGNING_KEY)
        return key

    def _sign(self, text: str) -> str:
        return hmac.new(self.signing_key().encode(), text.encode(), hashlib.sha256).hexdigest()

    @staticmethod
    def _must_exist(db: sqlite3.Connection, person_id: int) -> None:
        if db.execute("SELECT 1 FROM people WHERE id = ?", (person_id,)).fetchone() is None:
            raise KeyError(person_id)
