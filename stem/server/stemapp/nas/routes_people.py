"""Signing in, which only the owner can, and managing the people with codes."""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from stemapp.nas.entries import Entries
from stemapp.nas.guard import DEVICE_COOKIE, SESSION_COOKIE
from stemapp.nas.passes import Passes
from stemapp.nas.people import DAY, People, Person, Refused, WrongSignIn


def signed_in(request: Request) -> Person:
    # The guard has already refused anyone who isn't, so this can't be None on closed routes.
    return request.state.person


def owner_only(request: Request) -> Person:
    person = signed_in(request)
    if not person.owner:
        raise HTTPException(403, "Only the owner can do that.")
    return person


LINK_OVER = "This link has expired or was already used. Ask for a new one."
Text = Field(max_length=1000)


class SetupForm(BaseModel):
    code: str = Text
    name: str = Text
    password: str = Text


class SignInForm(BaseModel):
    name: str = Text
    password: str = Text


class LinkForm(BaseModel):
    secret: str = Text


class JoinForm(BaseModel):
    secret: str = Text
    password: str = Text


class NameForm(BaseModel):
    name: str = Text


class OffForm(BaseModel):
    off: bool


def people_routes(people: People, passes: Passes, entries: Entries, sign_in_needed: bool = True) -> APIRouter:
    router = APIRouter(prefix="/api")

    def start_session(person: Person, response: Response) -> dict:
        for name, secret in (
            (SESSION_COOKIE, people.open_session(person)),
            (DEVICE_COOKIE, people.remember_device(person)),
        ):
            response.set_cookie(
                name,
                secret,
                max_age=400 * DAY,  # the server decides when it really ends
                path="/",
                secure=True,
                httponly=True,
                samesite="lax",
            )
        return {"name": person.name, "owner": person.owner}

    def rows() -> list[dict]:
        counts, usage = passes.counts(), entries.usage()
        found = []
        for person in people.everyone():
            has_code, devices = counts.get(person["id"], (False, 0))
            used = usage[person["id"]]
            found.append({
                **person, "hasCode": has_code, "devices": devices, "songs": used["songs"], "plays7": used["plays7"],
                "plays30": used["plays30"], "lastUsed": used["last_used"],
            })
        return found

    def row(person_id: int) -> dict:
        found = next((row for row in rows() if row["id"] == person_id), None)
        if found is None:
            raise HTTPException(404, "That person was already removed.")
        return found

    def owners(secret: str) -> bool:
        """Whether this link is the owner's, from `python -m stemapp.nas owner-link`."""
        name = people.check_link(secret)
        return any(person["owner"] and person["name"] == name for person in people.everyone())

    @router.get("/me")
    def me(request: Request) -> dict:
        person = request.state.person
        always = {} if sign_in_needed else {"open": True}  # so that there is nothing to sign out of
        return {
            "me": {"name": person.name, "owner": person.owner, **always} if person else None,
            "needsSetup": person is None and people.setup_code() is not None,
        }

    @router.post("/setup")
    def setup(form: SetupForm, request: Request, response: Response) -> dict:
        person = people.create_owner(form.code, form.name, form.password, request.state.address)
        return start_session(person, response)

    @router.post("/sign-in")
    def sign_in(form: SignInForm, request: Request, response: Response) -> dict:
        person = people.check_password(form.name, form.password, request.state.address, request.state.device)
        if not person.owner:  # with a password from before there were codes
            raise WrongSignIn
        return start_session(person, response)

    @router.post("/sign-out", status_code=204)
    def sign_out(request: Request, response: Response) -> None:
        if request.state.session:
            people.sign_out(request.state.session)
        response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="lax")

    @router.post("/join/check")
    def check_link(form: LinkForm) -> dict:
        if not owners(form.secret):
            raise HTTPException(404, LINK_OVER)
        return {"name": people.check_link(form.secret)}

    @router.post("/join")
    def join(form: JoinForm, response: Response) -> dict:
        if not owners(form.secret):
            raise Refused(LINK_OVER)
        return start_session(people.join(form.secret, form.password), response)

    @router.get("/people", dependencies=[Depends(owner_only)])
    def everyone() -> list[dict]:
        return rows()

    @router.post("/people", status_code=201, dependencies=[Depends(owner_only)])
    def add(form: NameForm) -> dict:
        person, _ = people.add(form.name)  # the link that comes with it only works for the owner
        code = passes.new_code(person.id)
        return {"person": row(person.id), "code": code}

    @router.get("/people/{person_id}", dependencies=[Depends(owner_only)])
    def one(person_id: int) -> dict:
        return {
            "person": row(person_id),
            "devices": [
                {"id": d["id"], "label": d["label"], "made": d["made"], "lastUsed": d["last_used"]}
                for d in passes.devices(person_id)
            ],
            "songs": [
                {"id": e["song_id"], "title": e["title"], "artist": e["artist"], "added": e["added"],
                 "status": e["status"], "plays": e["plays"], "lastPlayed": e["last_played"]}
                for e in entries.of(person_id)
            ],
        }

    @router.patch("/people/{person_id}", dependencies=[Depends(owner_only)])
    def switch(person_id: int, form: OffForm) -> dict:
        if row(person_id)["owner"]:
            raise Refused("The owner can't be switched off.")
        passes.switch(person_id, form.off)
        return row(person_id)

    @router.post("/people/{person_id}/code", dependencies=[Depends(owner_only)])
    def new_code(person_id: int) -> dict:
        row(person_id)
        return {"code": passes.new_code(person_id)}

    @router.delete("/people/{person_id}", status_code=204, dependencies=[Depends(owner_only)])
    def remove(person_id: int) -> None:
        row(person_id)
        people.remove(person_id)

    @router.delete("/people/{person_id}/devices/{device_id}", status_code=204, dependencies=[Depends(owner_only)])
    def remove_device(person_id: int, device_id: int) -> None:
        try:
            passes.remove_device(person_id, device_id)
        except KeyError as error:
            raise HTTPException(404, "That device was already removed.") from error

    return router
