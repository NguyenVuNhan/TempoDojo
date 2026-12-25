import contextlib
import logging
import threading

import pytest

from stemapp.nas.db import Database
from stemapp.nas.people import DAY, People, Refused, Throttled, WrongSignIn
from stemapp.nas.settings import Settings, default_state

PASSWORD = "correct horse"


@pytest.fixture
def people(nas):
    nas.people.create_owner(nas.people.setup_code(), "Olive", PASSWORD, "a")
    return nas.people


def joined(people, name="Max"):
    person, secret = people.add(name)
    people.join(secret, PASSWORD)
    return person


def test_set_up_works_once_and_needs_the_code(nas):
    people = nas.people
    with pytest.raises(Refused):
        people.create_owner("wrong", "Olive", PASSWORD, "a")
    code = people.setup_code()
    assert people.create_owner(f" {code.upper()} ", "Olive", PASSWORD, "a").owner
    assert people.setup_code() is None
    with pytest.raises(Refused, match="already set up"):
        people.create_owner(code, "Eve", PASSWORD, "a")


def test_the_setup_code_cannot_be_guessed_quickly(nas):
    for _ in range(5):
        with pytest.raises(Refused, match="isn't right"):
            nas.people.create_owner("nope", "Eve", PASSWORD, "b")
    with pytest.raises(Throttled):
        nas.people.create_owner(nas.people.setup_code(), "Eve", PASSWORD, "b")


def test_password_length(people):
    _, secret = people.add("Max")
    with pytest.raises(Refused, match="at least 10"):
        people.join(secret, "123456789")
    assert people.join(secret, "1234567890").name == "Max"


@pytest.mark.real_hash
def test_nothing_secret_is_stored_or_logged(people, nas, caplog):
    caplog.set_level(logging.DEBUG)
    person, first = people.add("Max")
    people.join(first, "a very private password")
    session = people.open_session(people.check_password("max", "a very private password", "a"))
    second = people.new_link(person.id)
    with pytest.raises(WrongSignIn):
        people.check_password("max", "another private guess", "a")
    stored = nas.database._path.read_bytes() + nas.database.back_up().read_bytes()
    for secret in (first, second, session, "a very private password", "another private guess", nas.people._setup_code):
        assert secret.encode() not in stored
        assert secret not in caplog.text
    assert "Failed sign-in for 'max' from a" in caplog.text


def test_links_work_once_and_for_seven_days(people, clock):
    _, secret = people.add("Max")
    clock.wait(7 * DAY - 1)
    assert people.check_link(secret) == "Max"
    people.join(secret, PASSWORD)
    with pytest.raises(Refused, match="expired or was already used"):
        people.join(secret, PASSWORD)
    _, late = people.add("Tess")
    clock.wait(7 * DAY)
    assert people.check_link(late) is None


def test_a_new_link_cancels_the_old_one_the_password_and_every_session(people):
    person, first = people.add("Max")
    second = people.new_link(person.id)
    assert people.check_link(first) is None
    session = people.open_session(people.join(second, PASSWORD))
    third = people.new_link(person.id)
    assert people.who(session) is None
    with pytest.raises(WrongSignIn):
        people.check_password("Max", PASSWORD, "a")
    assert people.join(third, PASSWORD).id == person.id


def test_the_owner_keeps_their_password_until_the_new_link_is_used(people):
    owner = people.everyone()[0]
    people.new_link(owner["id"])
    assert people.check_password("Olive", PASSWORD, "a").owner


def test_sessions_last_90_days_after_last_use(people, clock):
    person = joined(people)
    session = people.open_session(person)
    clock.wait(60 * DAY)
    assert people.who(session) == person
    clock.wait(89 * DAY)
    assert people.who(session) == person
    clock.wait(90 * DAY)
    assert people.who(session) is None


def test_names_are_tidied_and_unique(people):
    assert people.add("  Max   Power ")[0].name == "Max Power"
    with pytest.raises(Refused, match="already has that name"):
        people.add("max power")
    for bad in ("", "   ", "x" * 61, "a\x00b"):
        with pytest.raises(Refused):
            people.add(bad)


def test_unknown_and_unjoined_people_get_the_same_answer_after_the_same_work(people, monkeypatch):
    joined(people)
    people.add("Tess")
    hashes = []
    monkeypatch.setattr("stemapp.nas.people._scrypt", lambda p, s: hashes.append(p) or b"x")
    for name in ("Max", "Tess", "Nobody"):
        with pytest.raises(WrongSignIn, match="That name and password don't match."):
            people.check_password(name, "wrong password", "a")
    assert len(hashes) == 3


def test_guessing_from_one_address_slows_down(people, clock):
    joined(people)

    def guess(address="bad"):
        people.check_password("Max", "wrong password", address)

    for _ in range(5):
        with pytest.raises(WrongSignIn):
            guess()
    for wait in (1, 2, 4, 8):
        with pytest.raises(Throttled):
            guess()
        clock.wait(wait)
        with pytest.raises(WrongSignIn):
            guess()
    for _ in range(9):
        clock.wait(900)
        with pytest.raises(WrongSignIn):
            guess()
    with pytest.raises(Throttled) as error:
        guess()
    assert error.value.seconds == 900
    assert people.check_password("Max", PASSWORD, "elsewhere")


def test_guessing_from_many_addresses_cannot_lock_someone_out(people, clock):
    device = people.remember_device(joined(people))
    for i in range(30):
        clock.wait(30)
        with pytest.raises(WrongSignIn):
            people.check_password("Max", "wrong password", f"bad{i}")
    with pytest.raises(Throttled) as error:
        people.check_password("Max", PASSWORD, "new phone")
    assert error.value.seconds <= 30
    assert people.check_password("Max", PASSWORD, "new phone", device)


def test_removing_a_person_removes_their_sign_ins_and_settings_only(people, nas):
    max_, tess = joined(people), joined(people, "Tess")
    session = people.open_session(max_)
    nas.settings.change(max_.id, "a" * 12, {"speed": 50})
    nas.settings.change(tess.id, "a" * 12, {"speed": 60})
    people.remove(max_.id)
    assert people.who(session) is None
    assert nas.settings.get(max_.id, "a" * 12) == default_state()
    assert nas.settings.get(tess.id, "a" * 12)["speed"] == 60
    with pytest.raises(Refused):
        people.remove(people.everyone()[0]["id"])
    with pytest.raises(KeyError):
        people.remove(max_.id)


def test_two_people_changing_one_song_at_once_keep_their_own_settings(people, nas):
    persons = [joined(people), joined(people, "Tess")]
    song = "a" * 12

    def change(person, base):
        for i in range(40):
            nas.settings.change(person.id, song, {"speed": base + i / 10})
            nas.settings.change(person.id, song, {"clickVolume": base / 100})

    threads = [threading.Thread(target=change, args=(p, b)) for p, b in zip(persons, (50, 80))]
    [t.start() for t in threads]
    [t.join() for t in threads]
    for person, base in zip(persons, (50, 80)):
        assert nas.settings.get(person.id, song) == {**default_state(), "speed": base + 3.9, "clickVolume": base / 100}


def test_everything_is_still_there_after_a_restart(people, nas, clock):
    session = people.open_session(joined(people))
    copy = nas.database.back_up()
    nas.database.close()
    for path in (nas.database._path, copy):
        database = Database(path)
        again = People(database, clock)
        assert again.setup_code() is None
        assert again.who(session).name == "Max"
        database.close()


def test_default_state_shape():
    state = default_state()
    assert (state["speed"], state["click"], state["clickVolume"], state["loop"], state["beats"]) == (100, True, 0.7, None, None)
    state["parts"]["drums"]["mute"] = True
    assert default_state()["parts"]["drums"] == {"volume": 1, "mute": False}


def guess(people, name="Max", address="bad", device=None, password="wrong password"):
    return people.check_password(name, password, address, device)


def test_signing_in_as_yourself_does_not_buy_more_guesses_at_someone_else(people):
    joined(people)
    wrong = 0
    with pytest.raises(Throttled):
        for _ in range(50):
            for _ in range(4):
                with pytest.raises(WrongSignIn):
                    guess(people, "Olive", "studio")
                wrong += 1
            guess(people, "Max", "studio", password=PASSWORD)
    assert wrong <= 5


def test_a_known_device_gets_in_however_hard_strangers_try(people, clock):
    person = joined(people)
    device = people.remember_device(person)
    for i in range(300):
        clock.wait(30)
        try:
            guess(people, address=f"bad{i}")
        except (WrongSignIn, Throttled):
            pass
    with pytest.raises(Throttled):
        guess(people, address="new phone", password=PASSWORD)
    assert guess(people, address="new phone", device=device, password=PASSWORD) == person
    with pytest.raises(Throttled):  # only for the person it belongs to
        for _ in range(6):
            with contextlib.suppress(WrongSignIn):
                guess(people, "Olive", "elsewhere", device)


def test_a_stolen_device_mark_is_still_slowed_down(people):
    device = people.remember_device(joined(people))
    for _ in range(5):
        with pytest.raises(WrongSignIn):
            guess(people, device=device)
    with pytest.raises(Throttled):
        guess(people, device=device)


def test_many_tries_at_once_count_before_they_are_checked(people, monkeypatch):
    joined(people)
    import time

    hashed = []

    def slow(password, salt):
        hashed.append(password)
        time.sleep(0.05)
        return b"x"

    monkeypatch.setattr("stemapp.nas.people._scrypt", slow)

    def one(i):
        try:
            guess(people)
        except Refused:
            pass

    threads = [threading.Thread(target=one, args=(i,)) for i in range(60)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert len(hashed) <= 5


def test_a_flood_of_sign_ins_is_turned_away_at_once(people, monkeypatch):
    person = joined(people)
    device = people.remember_device(person)
    let_go, waiting = threading.Event(), []
    real = lambda p, s: __import__("hashlib").sha512(s + p.encode()).digest()

    def stuck(password, salt):
        if password == "wrong password":
            waiting.append(1)
            let_go.wait(5)
        return real(password, salt)

    monkeypatch.setattr("stemapp.nas.people._scrypt", stuck)
    refusals = []

    def one(i):
        try:
            guess(people, f"nobody{i}", f"addr{i}")
        except Refused as error:
            refusals.append(type(error).__name__)

    threads = [threading.Thread(target=one, args=(i,)) for i in range(40)]
    [t.start() for t in threads]
    while len(refusals) < 36:
        pass
    assert len(waiting) == 4
    assert guess(people, device=device, password=PASSWORD) == person
    let_go.set()
    [t.join() for t in threads]
    assert refusals.count("Throttled") == 36


def test_one_ipv6_customer_counts_as_one_address(people):
    joined(people)
    for i in range(5):
        with pytest.raises(WrongSignIn):
            guess(people, address=f"2001:db8:1:2::{i}")
    with pytest.raises(Throttled):
        guess(people, address="2001:db8:1:2:ffff::9")
    with pytest.raises(WrongSignIn):
        guess(people, address="2001:db8:1:3::9")


def test_accented_names_match_however_they_are_typed(people):
    import unicodedata

    name = "Nguyễn"
    joined(people, unicodedata.normalize("NFD", name))
    assert guess(people, unicodedata.normalize("NFC", name), password=PASSWORD).name == name
    with pytest.raises(Refused, match="already has that name"):
        people.add(name)


def test_reading_still_works_when_the_database_cannot_be_written(people, nas, clock):
    import sqlite3

    person = joined(people)
    session = people.open_session(person)
    clock.wait(7200)
    nas.database._connection.execute("PRAGMA query_only = ON")
    assert people.who(session) == person
    nas.database._connection.execute("PRAGMA query_only = OFF")


def test_a_change_that_cannot_be_saved_is_undone_and_later_ones_work(people, nas):
    import sqlite3

    nas.database._connection.execute("PRAGMA busy_timeout = 50")
    other = sqlite3.connect(nas.database._path, isolation_level=None)
    other.execute("BEGIN")
    other.execute("SELECT count(*) FROM people").fetchone()
    with pytest.raises(sqlite3.OperationalError):
        nas.database.set("a", "1")
    other.execute("COMMIT")
    assert not nas.database._connection.in_transaction
    nas.database.set("b", "2")
    assert other.execute("SELECT key FROM meta WHERE key IN ('a', 'b')").fetchall() == [("b",)]
    other.close()
