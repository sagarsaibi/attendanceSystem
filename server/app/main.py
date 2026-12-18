from __future__ import annotations

import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .config import Settings
from .database import Database, IntegrityError
from .errors import api_error
from .face import FaceEngine
from .routes import attendance, auth, reports, students
from .security import hash_password
from .time_utils import get_zone, iso_utc, now_utc

logger = logging.getLogger("rollcall")
logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

DEFAULT_JWT_SECRET = "dev-secret-change-this-in-production"

VERCEL_NEEDS_POSTGRES = (
    "Rollcall on Vercel needs PostgreSQL because the Vercel Function filesystem is read-only, "
    "so the SQLite file cannot be used. Set DATABASE_URL (for example a Neon, Supabase or Vercel "
    "Postgres connection string) in the project's Environment Variables and redeploy."
)


def _seed_admin(db: Database, settings: Settings) -> None:
    try:
        with db.connection() as conn:
            count = conn.execute("SELECT COUNT(*) AS n FROM admins").fetchone()["n"]
            if count:
                return
            conn.execute(
                "INSERT INTO admins (username, password_hash, display_name, created_at) VALUES (?, ?, ?, ?)",
                (
                    settings.admin_username,
                    hash_password(settings.admin_password),
                    settings.admin_name,
                    iso_utc(now_utc()),
                ),
            )
    except IntegrityError:
        # Another worker booted at the same time and created the first admin.
        return
    logger.warning(
        "Created the first admin account '%s'. Sign in and change the password from Account.",
        settings.admin_username,
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    active_settings = settings or Settings.from_env()
    get_zone(active_settings.timezone)  # fail fast on a bad timezone name

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        # Vercel sets VERCEL=1. Its functions have a read-only, per-instance filesystem,
        # so fail fast with an actionable message instead of trying to create a SQLite file.
        if os.getenv("VERCEL") and not active_settings.database_url:
            raise RuntimeError(VERCEL_NEEDS_POSTGRES)
        db = Database.from_settings(active_settings)
        db.init_schema()
        _seed_admin(db, active_settings)
        app.state.db = db
        app.state.face_engine = FaceEngine(active_settings.models_dir)
        logger.info("Database ready: %s", db.description)
        if active_settings.jwt_secret == DEFAULT_JWT_SECRET:
            logger.warning("JWT_SECRET is still the development default. Set a long random value in production.")
        yield

    app = FastAPI(
        title="Rollcall Attendance API",
        description=(
            "Face-recognition attendance for students: admin registration, live check-in/out "
            "scanning, and attendance reports."
        ),
        version="1.0.0",
        lifespan=lifespan,
        docs_url="/docs",
        redoc_url=None,
    )
    app.state.settings = active_settings

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(auth.router)
    app.include_router(students.router)
    app.include_router(attendance.router)
    app.include_router(reports.router)

    @app.get("/api/health", tags=["system"])
    def health(request: Request) -> dict:
        engine: FaceEngine = request.app.state.face_engine
        return {
            "status": "ok",
            "models_ready": engine.models_available,
            "timezone": active_settings.timezone,
            "database": request.app.state.db.backend,
        }

    @app.get("/", include_in_schema=False)
    def root() -> RedirectResponse:
        return RedirectResponse(url="/admin/")

    @app.get("/admin", include_in_schema=False)
    def admin_root() -> RedirectResponse:
        return RedirectResponse(url="/admin/")

    @app.get("/admin/user", include_in_schema=False)
    @app.get("/admin/user/", include_in_schema=False)
    def legacy_scanner_url() -> RedirectResponse:
        # The scanner used to live inside the admin app. Old links still work, but
        # they are sent to the standalone public scanner outside the admin section.
        return RedirectResponse(url="/user")

    admin_dist = active_settings.admin_dist.resolve()
    assets_dir = admin_dist / "assets"
    if assets_dir.is_dir():
        app.mount("/admin/assets", StaticFiles(directory=assets_dir), name="admin-assets")

    @app.get("/admin/{asset_path:path}", include_in_schema=False)
    def admin_spa(asset_path: str) -> FileResponse:
        # Serve real files from the built admin app; every other path falls back
        # to index.html so client-side routes work on refresh.
        if asset_path:
            candidate = (admin_dist / asset_path).resolve()
            try:
                candidate.relative_to(admin_dist)
            except ValueError:
                candidate = Path("/nonexistent")
            if candidate.is_file():
                return FileResponse(candidate)
        index = admin_dist / "index.html"
        if not index.is_file():
            raise api_error(
                404,
                "admin_not_built",
                "The admin app has not been built yet. Run `npm run build` in the admin folder.",
            )
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    # Public browser scanner: a standalone app at /user with its own HTML, JS
    # bundle and asset folder (admin/dist-user). It contains no admin routes,
    # admin session handling or links into /admin, so it is safe to launch on a
    # public device.
    user_dist = active_settings.user_dist.resolve()

    def scanner_index() -> FileResponse:
        index = user_dist / "index.html"
        if not index.is_file():
            raise api_error(
                404,
                "scanner_not_built",
                "The browser scanner has not been built yet. Run `npm run build` in the admin folder.",
            )
        return FileResponse(index, headers={"Cache-Control": "no-cache"})

    @app.get("/user", include_in_schema=False)
    @app.get("/user/", include_in_schema=False)
    def user_scanner() -> FileResponse:
        return scanner_index()

    user_assets = user_dist / "assets"
    if user_assets.is_dir():
        app.mount("/user/assets", StaticFiles(directory=user_assets), name="user-assets")

    @app.get("/user/{asset_path:path}", include_in_schema=False)
    def user_scanner_assets(asset_path: str) -> FileResponse:
        # Serve real files from the scanner build (favicon, public assets); any
        # other path falls back to the scanner's own index.html, never the admin app.
        if asset_path:
            candidate = (user_dist / asset_path).resolve()
            try:
                candidate.relative_to(user_dist)
            except ValueError:
                candidate = Path("/nonexistent")
            if candidate.is_file():
                return FileResponse(candidate)
        return scanner_index()

    return app


app = create_app()
