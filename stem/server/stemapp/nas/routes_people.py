"""Signing in, and managing who can."""

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from stemapp.nas.guard import DEVICE_COOKIE, SESSION_COOKIE
from stemapp.nas.people import DAY, People, Person


def signed_in(request: Request) -> Person:
    # The guard has already refused anyone who isn't, so this can't be None on closed routes.
    return request.state.person


def owner_only(request: Request) -> Person:
    person = signed_in(request)
    if not person.owner:
        raise HTTPException(403, "Only the owner can do that.")
    return person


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


def people_routes(people: People, address: str) -> APIRouter:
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

    def link(secret: str) -> str:
        return f"{address}/#/join/{secret}"

    @router.get("/me")
    def me(request: Request) -> dict:
        person = request.state.person
        return {
            "me": {"name": person.name, "owner": person.owner} if person else None,
            "needsSetup": person is None and people.setup_code() is not None,
        }

    @router.post("/setup")
    def setup(form: SetupForm, request: Request, response: Response) -> dict:
        person = people.create_owner(form.code, form.name, form.password, request.state.address)
        return start_session(person, response)

    @router.post("/sign-in")
    def sign_in(form: SignInForm, request: Request, response: Response) -> dict:
        return start_session(
            people.check_password(form.name, form.password, request.state.address, request.state.device), response
        )

    @router.post("/sign-out", status_code=204)
    def sign_out(request: Request, response: Response) -> None:
        if request.state.session:
            people.sign_out(request.state.session)
        response.delete_cookie(SESSION_COOKIE, path="/", secure=True, httponly=True, samesite="lax")

    @router.post("/join/check")
    def check_link(form: LinkForm) -> dict:
        name = people.check_link(form.secret)
        if name is None:
            raise HTTPException(404, "This link has expired or was already used. Ask for a new one.")
        return {"name": name}

    @router.post("/join")
    def join(form: JoinForm, response: Response) -> dict:
        return start_session(people.join(form.secret, form.password), response)

    @router.get("/people", dependencies=[Depends(owner_only)])
    def everyone() -> list[dict]:
        return people.everyone()

    @router.post("/people", status_code=201, dependencies=[Depends(owner_only)])
    def add(form: NameForm) -> dict:
        person, secret = people.add(form.name)
        return {"person": {**person._asdict(), "joined": False}, "link": link(secret)}

    @router.post("/people/{person_id}/link", dependencies=[Depends(owner_only)])
    def new_link(person_id: int) -> dict:
        try:
            return {"link": link(people.new_link(person_id))}
        except KeyError as error:
            raise HTTPException(404, "That person was already removed.") from error

    @router.delete("/people/{person_id}", status_code=204, dependencies=[Depends(owner_only)])
    def remove(person_id: int) -> None:
        try:
            people.remove(person_id)
        except KeyError as error:
            raise HTTPException(404, "That person was already removed.") from error

    return router
