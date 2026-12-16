import os
import secrets

import httpx

from fastapi import Cookie, Header, HTTPException


def identity(token, role, authorization=None, session=None, profile=False):
    origin = os.getenv("PULSE_AUTH_ORIGIN")
    if origin:
        if not session and not (authorization and authorization.startswith("Bearer ")):
            raise HTTPException(401, "Войдите в Пульс")
        try:
            response = httpx.get(
                origin + "/api/auth/me",
                headers={"Authorization": authorization} if authorization else {},
                cookies={"pulse_session": session} if session else None,
                timeout=12,
                trust_env=False,
            )
            if response.status_code in (401, 403):
                raise HTTPException(401, "Войдите в Пульс")
            response.raise_for_status()
            user = response.json()["user"]
            allowed = {"staff": ("officer",), "student": ("student", "starosta")}
            if user["role"] not in allowed[role]:
                raise HTTPException(403, "Нет доступа")
            return user if profile else user["id"]
        except (httpx.HTTPError, KeyError, ValueError, TypeError):
            raise HTTPException(503, "Сервис профилей недоступен")
    if os.getenv("PULSE_DEMO") == "1" and token == f"demo-{role}":
        return f"demo-{role}"
    for record in os.getenv("PULSE_USERS", "").split(","):
        parts = record.split(":")
        if (
            len(parts) == 3
            and parts[0] == role
            and parts[1]
            and token
            and secrets.compare_digest(parts[2], token)
        ):
            return parts[1]
    raise HTTPException(403, "Нет доступа")


def student(x_api_key: str = Header(""), authorization: str = Header(""), pulse_session: str | None = Cookie(None)):
    return identity(x_api_key, "student", authorization, pulse_session)


def staff(x_api_key: str = Header(""), authorization: str = Header(""), pulse_session: str | None = Cookie(None)):
    return identity(x_api_key, "staff", authorization, pulse_session)
