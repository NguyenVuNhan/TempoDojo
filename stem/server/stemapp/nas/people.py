"""Accounts, one-time links, sign-ins and slowing down password guessing."""

import hashlib
import hmac
import ipaddress
import itertools
import logging
import secrets
import sqlite3
import threading
import time
import unicodedata
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import NamedTuple

from stemapp.nas.db import Database

logger = logging.getLogger(__name__)

DAY = 86_400
LINK_LIFE = 7 * DAY
SESSION_LIFE = 90 * DAY
SHORTEST_PASSWORD = 10
LONGEST_PASSWORD = 200
FREE_TRIES = 5
LONGEST_WAIT = 900
ACCOUNT_FREE_TRIES = 20
ACCOUNT_WAIT = 30


class Person(NamedTuple):
    id: int
    name: str
    owner: bool


class Refused(Exception):
    """The message can be shown to the person."""


class WrongSignIn(Refused):
    def __init__(self) -> None:
        super().__init__("That name and password don't match.")


class Throttled(Refused):
    def __init__(self, seconds: float) -> None:
        self.seconds = max(1, round(seconds))
        super().__init__(f"Too many tries. Wait {self.seconds} seconds and try again.")


def fingerprint(secret: str) -> str:
    """For long random secrets only; passwords need the slow hash."""
    return hashlib.sha256(secret.encode()).hexdigest()


# Each hash needs 32 MB, and the NAS is short of memory, so do one at a time.
_hashing = threading.Lock()


def _scrypt(password: str, salt: bytes) -> bytes:
    with _hashing:
        return hashlib.scrypt(password.encode(), salt=salt, n=2**15, r=8, p=1, maxmem=64 * 1024 * 1024)


class _Room:
    """
    Waiting sign-ins use the same threads that send the music, so only a few may wait.
    Known devices have their own places, which strangers can't fill.
    """

    def __init__(self) -> None:
        self._strangers = threading.BoundedSemaphore(4)
        self._known = threading.BoundedSemaphore(2)

    @contextmanager
    def enter(self, known: bool) -> Iterator[None]:
        places = self._known if known else self._strangers
        if not places.acquire(blocking=False):
            raise Throttled(5)
        try:
            yield
        finally:
            places.release()


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"{salt.hex()}${_scrypt(password, salt).hex()}"


def _matches(password: str, stored: str) -> bool:
    salt, wanted = stored.split("$")
    return hmac.compare_digest(_scrypt(password, bytes.fromhex(salt)).hex(), wanted)


# Checked when there is no such person, so that takes just as long.
_NOBODY = f"{'00' * 16}${'00' * 64}"


def _check_password(password: str) -> None:
    if len(password) < SHORTEST_PASSWORD:
        raise Refused("Use at least 10 characters.")
    if len(password) > LONGEST_PASSWORD:
        raise Refused("Use at most 200 characters.")


def _name_key(name: str) -> str:
    """The same accented name can be typed as different characters."""
    return " ".join(unicodedata.normalize("NFKC", name).split()).casefold()


def _clean_name(name: str) -> tuple[str, str]:
    name = " ".join(unicodedata.normalize("NFC", name).split())
    if not name or len(name) > 60 or not name.isprintable():
        raise Refused("Enter a name of up to 60 characters.")
    return name, _name_key(name)


def _network(address: str) -> str:
    """One customer has a whole /64 of IPv6 addresses, so they count as one."""
    try:
        parsed = ipaddress.ip_address(address)
    except ValueError:
        return address
    return str(ipaddress.ip_network(f"{address}/64", strict=False)) if parsed.version == 6 else address


class _Guesses:
    """Failed sign-ins, kept in memory only. Each entry is how many, and when the last one was."""

    def __init__(self, now: Callable[[], float]) -> None:
        self._now = now
        self._lock = threading.Lock()
        # By (address, name) for strangers, so that signing in as yourself doesn't wipe out
        # your guesses at someone else.
        self._addresses: dict[str, dict[str, tuple[int, float]]] = {}
        self._others: dict[str, tuple[int, float]] = {}

    def _wait(self, count: int, last: float, free: int, longest: int | None = None) -> float:
        if count < free:
            return 0
        wait = longest if longest is not None else min(LONGEST_WAIT, 2 ** min(count - free, 20))
        return last + wait - self._now()

    def begin(self, name_key: str, address: str, device: str | None) -> None:
        """Counts this try as a failure at once, so that many at the same time can't slip through."""
        now = self._now()
        with self._lock:
            self._tidy(now)
            if device is not None:
                count, last = self._others.get(f"device {device}", (0, 0.0))
                wait = self._wait(count, last, FREE_TRIES)
            else:
                here = self._addresses.get(_network(address), {})
                total = sum(count for count, _ in here.values())
                wait = self._wait(total, max((last for _, last in here.values()), default=0.0), FREE_TRIES)
                count, last = self._others.get(f"account {name_key}", (0, 0.0))
                wait = max(wait, self._wait(count, last, ACCOUNT_FREE_TRIES, ACCOUNT_WAIT))
            if wait > 0:
                raise Throttled(wait)
            if device is not None:
                self._add(self._others, f"device {device}", now)
            else:
                self._add(self._addresses.setdefault(_network(address), {}), name_key, now)
                self._add(self._others, f"account {name_key}", now)

    def worked(self, name_key: str, address: str, device: str | None) -> None:
        with self._lock:
            if device is not None:
                self._others.pop(f"device {device}", None)
                return
            self._addresses.get(_network(address), {}).pop(name_key, None)
            self._others.pop(f"account {name_key}", None)

    @staticmethod
    def _add(entries: dict[str, tuple[int, float]], key: str, now: float) -> None:
        entries[key] = (entries.get(key, (0, 0.0))[0] + 1, now)

    def _tidy(self, now: float) -> None:
        if len(self._addresses) + len(self._others) < 10_000:
            return
        cutoff = now - 3600
        self._addresses = {
            address: names
            for address, names in self._addresses.items()
            if any(last > cutoff for _, last in names.values())
        }
        self._others = {key: value for key, value in self._others.items() if value[1] > cutoff}


class People:
    def __init__(self, database: Database, now: Callable[[], float] = time.time) -> None:
        self._database = database
        self._now = now
        self._guesses = _Guesses(now)
        self._room = _Room()
        self._setup_code = secrets.token_hex(4)

    # First owner

    def setup_code(self) -> str | None:
        with self._database.use() as db:
            has_owner = db.execute("SELECT 1 FROM people WHERE owner = 1").fetchone()
        return None if has_owner else self._setup_code

    def create_owner(self, code: str, name: str, password: str, address: str) -> Person:
        wanted = self.setup_code()
        if wanted is None:
            raise Refused("The app is already set up.")
        self._guesses.begin("", address, None)
        if not hmac.compare_digest(code.strip().lower().encode(), wanted.encode()):
            raise Refused("That set-up code isn't right.")
        self._guesses.worked("", address, None)
        name, key = _clean_name(name)
        _check_password(password)
        hashed = _hash_password(password)
        with self._database.use() as db:
            if self.setup_code() is None:
                raise Refused("The app is already set up.")
            row = db.execute(
                "INSERT INTO people (name, name_key, owner, password) VALUES (?, ?, 1, ?)", (name, key, hashed)
            )
        logger.info("Owner account created for %r from %s", name, address)
        return Person(row.lastrowid, name, True)

    def ensure_owner(self) -> None:
        """For an app without sign-in. This owner has no password; `owner-link` makes one if sign-in is turned on later."""
        with self._database.use() as db:
            if db.execute("SELECT 1 FROM people WHERE owner = 1").fetchone():
                return
            taken = {row["name_key"] for row in db.execute("SELECT name_key FROM people")}
            names = (f"Owner {number}" if number > 1 else "Owner" for number in itertools.count(1))
            name = next(name for name in names if _name_key(name) not in taken)
            db.execute("INSERT INTO people (name, name_key, owner) VALUES (?, ?, 1)", (name, _name_key(name)))
        logger.info("There is no sign-in, so everyone at home is %r", name)

    def the_owner(self) -> Person | None:
        with self._database.read() as db:
            row = db.execute("SELECT id, name FROM people WHERE owner = 1 ORDER BY id").fetchone()
        return Person(row["id"], row["name"], True) if row else None

    # Managed by the owner

    def everyone(self) -> list[dict]:
        with self._database.use() as db:
            rows = db.execute("SELECT * FROM people ORDER BY owner DESC, name_key").fetchall()
        return [
            {"id": r["id"], "name": r["name"], "owner": bool(r["owner"]), "off": bool(r["off"])}
            for r in rows
        ]

    def add(self, name: str) -> tuple[Person, str]:
        name, key = _clean_name(name)
        with self._database.use() as db:
            try:
                row = db.execute("INSERT INTO people (name, name_key) VALUES (?, ?)", (name, key))
            except sqlite3.IntegrityError as error:
                raise Refused("Someone already has that name.") from error
            secret = self._link(db, row.lastrowid)
        logger.info("Added %r", name)
        return Person(row.lastrowid, name, False), secret

    def new_link(self, person_id: int) -> str:
        with self._database.use() as db:
            person = self._person(db, person_id)
            db.execute("DELETE FROM sessions WHERE person_id = ?", (person_id,))
            db.execute("DELETE FROM devices WHERE person_id = ?", (person_id,))
            db.execute("UPDATE people SET password = NULL WHERE id = ? AND owner = 0", (person_id,))
            secret = self._link(db, person_id)
        logger.info("New link for %r; signed out everywhere", person.name)
        return secret

    def remove(self, person_id: int) -> None:
        with self._database.use() as db:
            person = self._person(db, person_id)
            if person.owner:
                raise Refused("The owner can't be removed.")
            db.execute("DELETE FROM people WHERE id = ?", (person_id,))
        logger.info("Removed %r", person.name)

    def _person(self, db: sqlite3.Connection, person_id: int) -> Person:
        row = db.execute("SELECT * FROM people WHERE id = ?", (person_id,)).fetchone()
        if row is None:
            raise KeyError(person_id)
        return Person(row["id"], row["name"], bool(row["owner"]))

    def _link(self, db: sqlite3.Connection, person_id: int) -> str:
        secret = secrets.token_urlsafe(32)
        db.execute("DELETE FROM links WHERE person_id = ?", (person_id,))
        db.execute("INSERT INTO links VALUES (?, ?, ?)", (fingerprint(secret), person_id, self._now() + LINK_LIFE))
        return secret

    # Joining and signing in

    def _linked(self, db: sqlite3.Connection, secret: str) -> Person | None:
        row = db.execute(
            "SELECT person_id FROM links WHERE secret = ? AND expires > ?", (fingerprint(secret), self._now())
        ).fetchone()
        return self._person(db, row["person_id"]) if row else None

    def check_link(self, secret: str) -> str | None:
        with self._database.use() as db:
            person = self._linked(db, secret)
        return person.name if person else None

    def join(self, secret: str, password: str) -> Person:
        _check_password(password)
        expired = Refused("This link has expired or was already used. Ask for a new one.")
        if self.check_link(secret) is None:
            raise expired
        hashed = _hash_password(password)
        with self._database.use() as db:
            person = self._linked(db, secret)
            if person is None:
                raise expired
            db.execute("UPDATE people SET password = ? WHERE id = ?", (hashed, person.id))
            db.execute("DELETE FROM links WHERE person_id = ?", (person.id,))
        logger.info("%r chose a password", person.name)
        return person

    def check_password(self, name: str, password: str, address: str, device: str | None = None) -> Person:
        """`device` is what `remember_device` gave this browser earlier, if it did."""
        key = _name_key(name)[:60]
        with self._database.use() as db:
            row = db.execute("SELECT * FROM people WHERE name_key = ?", (key,)).fetchone()
            mark = fingerprint(device) if device else None
            theirs = row and db.execute(
                "SELECT 1 FROM devices WHERE secret = ? AND person_id = ?", (mark, row["id"])
            ).fetchone()
        known = mark if theirs else None
        with self._room.enter(known is not None):
            self._guesses.begin(key, address, known)
            stored = row["password"] if row else None
            right = _matches(password[: LONGEST_PASSWORD + 1], stored or _NOBODY)
        if not (right and stored):
            logger.warning("Failed sign-in for %r from %s", name[:60], address)
            raise WrongSignIn
        self._guesses.worked(key, address, known)
        logger.info("%r signed in from %s", row["name"], address)
        return Person(row["id"], row["name"], bool(row["owner"]))

    def remember_device(self, person: Person) -> str:
        """Lets this browser try to sign in again even while strangers are guessing."""
        secret = secrets.token_urlsafe(32)
        with self._database.use() as db:
            db.execute("INSERT INTO devices VALUES (?, ?)", (fingerprint(secret), person.id))
        return secret

    def open_session(self, person: Person) -> str:
        secret = secrets.token_urlsafe(32)
        with self._database.use() as db:
            db.execute("DELETE FROM sessions WHERE last_used <= ?", (self._now() - SESSION_LIFE,))
            db.execute("INSERT INTO sessions VALUES (?, ?, ?)", (fingerprint(secret), person.id, self._now()))
        return secret

    def who(self, session: str) -> Person | None:
        now = self._now()
        with self._database.read() as db:
            row = db.execute(
                "SELECT s.last_used, p.* FROM sessions s JOIN people p ON p.id = s.person_id"
                " WHERE s.secret = ? AND s.last_used > ?",
                (fingerprint(session), now - SESSION_LIFE),
            ).fetchone()
        if row is None:
            return None
        if now - row["last_used"] > 3600:
            try:
                with self._database.use() as db:
                    db.execute("UPDATE sessions SET last_used = ? WHERE secret = ?", (now, fingerprint(session)))
            except sqlite3.Error:
                logger.exception("Can't write to the database")  # no reason to stop the music
        return Person(row["id"], row["name"], bool(row["owner"]))

    def sign_out(self, session: str) -> None:
        with self._database.use() as db:
            db.execute("DELETE FROM sessions WHERE secret = ?", (fingerprint(session),))
