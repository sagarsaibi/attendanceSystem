from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

SERVER_ROOT = Path(__file__).resolve().parents[1]
REPO_ROOT = SERVER_ROOT.parent

try:  # Load server/.env when present; real environment variables still win.
    from dotenv import load_dotenv

    load_dotenv(SERVER_ROOT / ".env", override=False)
except ImportError:  # pragma: no cover - python-dotenv ships with uvicorn[standard]
    pass


def _env(name: str, default: str) -> str:
    value = os.getenv(name)
    return default if value is None or value.strip() == "" else value.strip()


def _path(name: str, default: Path) -> Path:
    raw = os.getenv(name)
    if raw is None or raw.strip() == "":
        return default
    path = Path(raw.strip()).expanduser()
    return path if path.is_absolute() else (SERVER_ROOT / path).resolve()


def _float(name: str, default: float) -> float:
    raw = os.getenv(name)
    try:
        return float(raw) if raw is not None and raw.strip() != "" else default
    except ValueError:
        return default


def _int(name: str, default: int) -> int:
    raw = os.getenv(name)
    try:
        return int(raw) if raw is not None and raw.strip() != "" else default
    except ValueError:
        return default


@dataclass(frozen=True)
class Settings:
    db_path: Path = SERVER_ROOT / "data" / "attendance.db"
    # Optional PostgreSQL URL (postgresql://user:password@host:5432/dbname). When set,
    # SQLite and db_path are ignored and every query runs on PostgreSQL instead.
    database_url: str | None = None
    models_dir: Path = SERVER_ROOT / "models"
    admin_dist: Path = REPO_ROOT / "admin" / "dist"
    # Built standalone public scanner served at /user (separate from the admin app).
    user_dist: Path = REPO_ROOT / "admin" / "dist-user"
    jwt_secret: str = "dev-secret-change-this-in-production"
    jwt_expire_minutes: int = 720
    admin_username: str = "admin"
    admin_password: str = "admin123"
    admin_name: str = "Administrator"
    timezone: str = "Asia/Kolkata"
    match_threshold: float = 0.40
    match_margin: float = 0.05
    duplicate_window_seconds: int = 45
    kiosk_key: str | None = None
    max_upload_mb: int = 8

    @classmethod
    def from_env(cls) -> "Settings":
        kiosk_key = os.getenv("KIOSK_KEY")
        database_url = os.getenv("DATABASE_URL")
        # Vercel Functions reject request bodies above 4.5 MB before they reach the app,
        # so deployments on Vercel default to a 4 MB photo limit instead of 8 MB.
        upload_default = 4 if os.getenv("VERCEL") else 8
        return cls(
            db_path=_path("DATABASE_PATH", SERVER_ROOT / "data" / "attendance.db"),
            database_url=database_url.strip() if database_url and database_url.strip() else None,
            models_dir=_path("MODELS_DIR", SERVER_ROOT / "models"),
            admin_dist=_path("ADMIN_DIST", REPO_ROOT / "admin" / "dist"),
            user_dist=_path("USER_DIST", REPO_ROOT / "admin" / "dist-user"),
            jwt_secret=_env("JWT_SECRET", "dev-secret-change-this-in-production"),
            jwt_expire_minutes=_int("JWT_EXPIRE_MINUTES", 720),
            admin_username=_env("ADMIN_USERNAME", "admin"),
            admin_password=_env("ADMIN_PASSWORD", "admin123"),
            admin_name=_env("ADMIN_NAME", "Administrator"),
            timezone=_env("APP_TIMEZONE", "Asia/Kolkata"),
            match_threshold=_float("MATCH_THRESHOLD", 0.40),
            match_margin=_float("MATCH_MARGIN", 0.05),
            duplicate_window_seconds=_int("DUPLICATE_WINDOW_SECONDS", 45),
            kiosk_key=kiosk_key.strip() if kiosk_key and kiosk_key.strip() else None,
            max_upload_mb=_int("MAX_UPLOAD_MB", upload_default),
        )

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024
