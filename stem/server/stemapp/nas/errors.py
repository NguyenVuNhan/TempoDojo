"""How both apps of the NAS service tell what went wrong."""

import errno

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException

from stemapp.nas.people import Refused, Throttled


def answer(status: int, detail: str, **more) -> JSONResponse:
    return JSONResponse({"detail": detail, **more}, status)


def refusal(error: Refused, status: int) -> JSONResponse:
    if isinstance(error, Throttled):
        return JSONResponse({"detail": str(error)}, 429, headers={"Retry-After": str(error.seconds)})
    return answer(status, str(error))


def tell_errors(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def invalid(_request: Request, error: RequestValidationError) -> JSONResponse:
        # Never echo what was sent: it may be a password.
        first = error.errors()[0]
        where = ".".join(str(part) for part in first["loc"] if part != "body")
        return answer(422, f"{where}: {first['msg']}" if where else first["msg"])

    @app.exception_handler(HTTPException)
    async def http_error(_request: Request, error: HTTPException) -> JSONResponse:
        return JSONResponse({"detail": str(error.detail)}, error.status_code, headers=error.headers)

    @app.exception_handler(OSError)
    async def disk(_request: Request, error: OSError) -> JSONResponse:
        if error.errno == errno.ENOSPC:
            return answer(507, "Not enough disk space.")
        raise error
