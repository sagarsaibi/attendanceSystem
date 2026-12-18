from __future__ import annotations

from typing import Any

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import Settings
from .database import Database
from .errors import api_error
from .face import FaceEngine
from .security import decode_access_token

bearer_scheme = HTTPBearer(auto_error=False)


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_db(request: Request) -> Database:
    return request.app.state.db


def get_face_engine(request: Request) -> FaceEngine:
    return request.app.state.face_engine


def get_current_admin(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    settings: Settings = Depends(get_settings),
    db: Database = Depends(get_db),
) -> dict[str, Any]:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise api_error(401, "unauthorized", "Sign in to continue.")
    admin_id = decode_access_token(credentials.credentials, settings)
    if admin_id is None:
        raise api_error(401, "unauthorized", "Your session has expired. Please sign in again.")
    with db.connection() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, created_at FROM admins WHERE id = ?",
            (admin_id,),
        ).fetchone()
    if row is None:
        raise api_error(401, "unauthorized", "Your session is no longer valid. Please sign in again.")
    return dict(row)
