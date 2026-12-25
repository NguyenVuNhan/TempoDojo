import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import pytest

from stemapp.nas.people import Refused, Throttled
from stemapp.nas.passes import Passes

HOME = "203.0.113.9"
WRONG = "That code isn't right, or it was switched off."
FULL = "This code is already used on 5 devices. Ask for one to be removed."


@pytest.fixture
def passes(nas, clock):
    return Passes(nas.database, clock)


@pytest.fixture
def max_id(nas):
    return nas.people.add("Max")[0].id


@pytest.fixture
def code(passes, max_id):
    return passes.new_code(max_id)


def test_a_code_opens_the_app_and_is_kept_only_as_a_hash(nas, passes, code):
    assert re.fullmatch(r"[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}", code)
    person, device_pass = passes.activate(code, "Phone", HOME)
    assert person.name == "Max"
    assert passes.who(device_pass) == person
    stored = "\n".join(nas.database._connection.iterdump())
    for secret in (code, code.replace("-", ""), device_pass, device_pass.split(".")[1]):
        assert secret not in stored


def test_codes_differ(passes, max_id):
    assert len({passes.new_code(max_id) for _ in range(50)}) == 50


@pytest.mark.parametrize("typed", [
    str.lower, lambda code: code.replace("-", ""), lambda code: f"  {code.replace('-', ' ')}\n",
])
def test_a_code_may_be_typed_loosely(passes, code, typed):
    assert passes.activate(typed(code), "Phone", HOME)[0].name == "Max"


def test_letters_that_look_like_digits(passes, max_id, monkeypatch):
    digits = iter("0110" * 4)
    monkeypatch.setattr("stemapp.nas.passes.secrets.choice", lambda _: next(digits))
    assert passes.new_code(max_id) == "0110-0110-0110-0110"
    assert passes.activate("OIlo-oLI0-0110-O11O", "Phone", HOME)[0].name == "Max"


def test_five_devices(passes, max_id, code):
    for number in range(5):
        passes.activate(code, f"Device {number}", HOME)
    with pytest.raises(Refused, match=re.escape(FULL)):
        passes.activate(code, "One more", HOME)
    devices = passes.devices(max_id)
    assert sorted(device["label"] for device in devices) == [f"Device {number}" for number in range(5)]
    passes.remove_device(max_id, devices[0]["id"])
    passes.activate(code, "One more", HOME)
    assert len(passes.devices(max_id)) == 5


def test_devices_added_at_the_same_moment_stay_within_five(passes, max_id, code):
    def add(number):
        try:
            passes.activate(code, "Phone", f"203.0.113.{number}")
        except Refused:
            pass

    with ThreadPoolExecutor(8) as pool:
        list(pool.map(add, range(20)))
    assert len(passes.devices(max_id)) == 5


def test_guessing_is_slowed_down_for_that_address_only(passes, code, clock):
    for _ in range(5):
        with pytest.raises(Refused, match=re.escape(WRONG)):
            passes.activate("AAAA-AAAA-AAAA-AAAA", "Phone", HOME)
    with pytest.raises(Throttled):
        passes.activate(code, "Phone", HOME)
    assert passes.activate(code, "Phone", "198.51.100.7")
    clock.wait(3600)
    assert passes.activate(code, "Phone", HOME)


@pytest.mark.parametrize("junk", ["", "-", "é" * 16, "A" * 5000])
def test_junk_is_a_wrong_code(passes, code, junk):
    with pytest.raises(Refused, match=re.escape(WRONG)):
        passes.activate(junk, "Phone", HOME)


def test_only_a_whole_untouched_pass_counts(passes, code):
    _, good = passes.activate(code, "Phone", HOME)
    version, token, signature = good.split(".")
    other = lambda text: ("A" if text[0] != "A" else "B") + text[1:]  # noqa: E731
    for bad in ("", "x", "..", f"v2.{token}.{signature}", f"{version}.{other(token)}.{signature}",
                f"{version}.{token}.{other(signature)}", f"{version}.{token}", f"{good}.x", "é.é.é"):
        assert passes.who(bad) is None
    assert passes.who(good)


def test_what_ends_a_pass(nas, passes, max_id, code):
    def fresh(code):
        return passes.activate(code, "Phone", HOME)[1]

    left = fresh(code)
    passes.deactivate(left)
    assert passes.who(left) is None

    kept = fresh(code)
    passes.switch(max_id, True)
    assert passes.who(kept) is None
    with pytest.raises(Refused, match=re.escape(WRONG)):
        passes.activate(code, "Phone", HOME)
    passes.switch(max_id, False)
    assert passes.who(kept).name == "Max"

    newer = passes.new_code(max_id)
    assert passes.who(kept) is None and passes.devices(max_id) == []
    with pytest.raises(Refused, match=re.escape(WRONG)):
        passes.activate(code, "Phone", HOME)

    last = fresh(newer)
    nas.people.remove(max_id)
    assert passes.who(last) is None


def test_someone_elses_device_cannot_be_removed(nas, passes, max_id, code):
    passes.activate(code, "Phone", HOME)
    ana = nas.people.add("Ana")[0].id
    with pytest.raises(KeyError):
        passes.remove_device(ana, passes.devices(max_id)[0]["id"])
    assert len(passes.devices(max_id)) == 1


def test_people_who_are_not_there(passes):
    for call in (lambda: passes.new_code(99), lambda: passes.switch(99, True)):
        with pytest.raises(KeyError):
            call()


@pytest.mark.parametrize("given, kept", [("  My\tphone ", "My phone"), ("", "Device"), ("\x00\x07", "Device"), ("a" * 99, "a" * 60)])
def test_labels_are_tidied(passes, max_id, code, given, kept):
    passes.activate(code, given, HOME)
    assert passes.devices(max_id)[0]["label"] == kept


def test_last_used_is_noted_hourly_and_never_stops_the_music(nas, passes, max_id, code, clock, monkeypatch):
    _, device_pass = passes.activate(code, "Phone", HOME)
    start = clock()
    clock.wait(3500)
    passes.who(device_pass)
    assert passes.devices(max_id)[0]["last_used"] == start
    clock.wait(200)
    passes.who(device_pass)
    assert passes.devices(max_id)[0]["last_used"] == start + 3700
    clock.wait(3700)

    def full():
        raise sqlite3.OperationalError("database or disk is full")

    monkeypatch.setattr(nas.database, "use", full)
    assert passes.who(device_pass).name == "Max"


def test_the_signing_key_stays_the_same(nas, passes, clock):
    assert len(passes.signing_key()) >= 32
    assert Passes(nas.database, clock).signing_key() == passes.signing_key()
