from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import DEFAULT_JWT_SECRET, create_app

SERVER_ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures"

# When TEST_DATABASE_URL points at a disposable PostgreSQL database, the whole
# API suite runs against PostgreSQL instead of per-test SQLite files. The target
# schema is dropped and recreated between tests, so never point it at real data.
TEST_DATABASE_URL = os.getenv("TEST_DATABASE_URL") or None


def reset_postgres(url: str) -> None:
    import psycopg

    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute("DROP SCHEMA IF EXISTS public CASCADE")
        conn.execute("CREATE SCHEMA public")


def base_settings(tmp_path: Path, **overrides) -> Settings:
    settings = Settings(
        db_path=tmp_path / "test.db",
        database_url=TEST_DATABASE_URL,
        models_dir=SERVER_ROOT / "models",
        admin_dist=tmp_path / "missing-admin-dist",
        user_dist=tmp_path / "missing-user-dist",
        jwt_secret="test-secret-that-is-definitely-long-enough-for-hs256",
        admin_username="admin",
        admin_password="test-password-123",
        admin_name="Test Administrator",
        timezone="Asia/Kolkata",
        match_threshold=0.40,
        match_margin=0.05,
        duplicate_window_seconds=45,
        kiosk_key=None,
    )
    return replace(settings, **overrides)


@pytest.fixture
def make_client(tmp_path):
    clients: list[TestClient] = []

    def factory(**overrides) -> TestClient:
        if overrides.get("jwt_secret") is None:
            overrides.pop("jwt_secret", None)
        database_url = overrides.get("database_url", TEST_DATABASE_URL)
        if database_url:
            reset_postgres(database_url)
        app = create_app(base_settings(tmp_path, **overrides))
        client = TestClient(app)
        client.__enter__()
        clients.append(client)
        return client

    yield factory
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client) -> TestClient:
    return make_client()


@pytest.fixture
def fast_client(make_client) -> TestClient:
    """Client whose duplicate window is zero so a test can toggle in/out immediately."""
    return make_client(duplicate_window_seconds=0)


def login(client: TestClient, password: str = "test-password-123") -> dict[str, str]:
    response = client.post(
        "/api/auth/login", json={"username": "admin", "password": password}
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['token']}"}


def register_student(
    client: TestClient,
    headers: dict[str, str],
    *,
    student_id: str = "CS-001",
    full_name: str = "Barack Obama",
    photo: str | Path = "obama.jpg",
    email: str = "student@example.edu",
    department: str = "Computer Science",
    year: str = "3rd Year",
):
    path = FIXTURES / photo if isinstance(photo, str) else photo
    with open(path, "rb") as handle:
        return client.post(
            "/api/students",
            headers=headers,
            data={
                "student_id": student_id,
                "full_name": full_name,
                "email": email,
                "department": department,
                "year": year,
            },
            files={"photo": (path.name, handle, "image/jpeg")},
        )


def scan(client: TestClient, photo: str | Path = "obama2.jpg", headers: dict[str, str] | None = None):
    path = FIXTURES / photo if isinstance(photo, str) else photo
    with open(path, "rb") as handle:
        return client.post(
            "/api/attendance/scan",
            headers=headers or {},
            files={"image": (path.name, handle, "image/jpeg")},
        )
