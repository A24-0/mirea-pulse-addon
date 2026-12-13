import os
import secrets

from fastapi import Header, HTTPException


def identity(token, role):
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


def student(x_api_key: str = Header("")):
    return identity(x_api_key, "student")


def staff(x_api_key: str = Header("")):
    return identity(x_api_key, "staff")
