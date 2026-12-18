from __future__ import annotations

from fastapi import APIRouter, Depends

from ..config import Settings
from ..database import Database
from ..deps import get_current_admin, get_db, get_settings
from ..errors import api_error
from ..schemas import (
    AdminOut,
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    MessageResponse,
)
from ..security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])

# A fixed hash so a missing username costs the same time as a wrong password.
_DUMMY_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEe.4T8o3G7c9v9L5G5G6E1q3bJ6oQeW9bS"


def _admin_out(row: dict) -> AdminOut:
    return AdminOut(id=row["id"], username=row["username"], display_name=row["display_name"])


@router.post("/login", response_model=LoginResponse)
def login(
    payload: LoginRequest,
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> LoginResponse:
    username = payload.username.strip()
    with db.connection() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, password_hash FROM admins WHERE LOWER(username) = LOWER(?)",
            (username,),
        ).fetchone()
    if row is None:
        verify_password(payload.password, _DUMMY_HASH)
        raise api_error(401, "invalid_credentials", "Incorrect username or password.")
    if not verify_password(payload.password, row["password_hash"]):
        raise api_error(401, "invalid_credentials", "Incorrect username or password.")

    token, expires_in = create_access_token(row["id"], settings)
    return LoginResponse(token=token, expires_in=expires_in, admin=_admin_out(dict(row)))


@router.get("/me", response_model=AdminOut)
def me(admin: dict = Depends(get_current_admin)) -> AdminOut:
    return _admin_out(admin)


@router.post("/change-password", response_model=MessageResponse)
def change_password(
    payload: ChangePasswordRequest,
    admin: dict = Depends(get_current_admin),
    db: Database = Depends(get_db),
) -> MessageResponse:
    with db.connection() as conn:
        row = conn.execute(
            "SELECT id, password_hash FROM admins WHERE id = ?", (admin["id"],)
        ).fetchone()
        if row is None:
            raise api_error(401, "unauthorized", "Your session is no longer valid.")
        if not verify_password(payload.current_password, row["password_hash"]):
            raise api_error(400, "wrong_password", "Your current password is incorrect.")
        if verify_password(payload.new_password, row["password_hash"]):
            raise api_error(400, "same_password", "Choose a new password that differs from the current one.")
        conn.execute(
            "UPDATE admins SET password_hash = ? WHERE id = ?",
            (hash_password(payload.new_password), admin["id"]),
        )
    return MessageResponse(message="Password updated. Use it next time you sign in.")
