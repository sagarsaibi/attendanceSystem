from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.database import Database
from app.main import create_app
from app.migrate import migrate_sqlite_to_postgres
from app.security import hash_password

from .conftest import SERVER_ROOT, register_student, reset_postgres

POSTGRES_URL = os.getenv("TEST_DATABASE_URL")

pytestmark = pytest.mark.skipif(
    not POSTGRES_URL,
    reason="set TEST_DATABASE_URL to a disposable PostgreSQL database to run migration tests",
)


def _build_source_sqlite(tmp_path: Path) -> Path:
    path = tmp_path / "source.db"
    db = Database(path)
    db.init_schema()
    now = "2026-01-05T04:00:00.000000+00:00"
    check_out = "2026-01-05T06:30:00.000000+00:00"
    with db.connection() as conn:
        conn.execute(
            "INSERT INTO admins (id, username, password_hash, display_name, created_at) VALUES (?, ?, ?, ?, ?)",
            (1, "admin", hash_password("source-password-123"), "Source Admin", now),
        )
        conn.execute(
            "INSERT INTO students (id, student_id, full_name, email, department, year, status, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (7, "EC-007", "Jordan Ellis", "jordan@example.edu", "Electronics", "2nd Year", "active", now, now),
        )
        conn.execute(
            "INSERT INTO face_templates (id, student_id, embedding, created_at) VALUES (?, ?, ?, ?)",
            (3, 7, "[0.1, 0.2, 0.3]", now),
        )
        conn.execute(
            "INSERT INTO attendance_sessions (id, student_id, attendance_date, check_in_at, check_out_at, "
            "check_in_similarity, check_out_similarity, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (11, 7, "2026-01-05", now, check_out, 0.91, 0.88, now),
        )
        conn.execute(
            "INSERT INTO attendance_events (id, student_id, session_id, type, occurred_at, similarity, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (21, 7, 11, "check_in", now, 0.91, now),
        )
    return path


def test_dry_run_counts_without_writing(tmp_path):
    source = _build_source_sqlite(tmp_path)
    counts = migrate_sqlite_to_postgres(source, None, dry_run=True, progress=lambda _line: None)
    assert counts == {
        "admins": 1,
        "students": 1,
        "face_templates": 1,
        "attendance_sessions": 1,
        "attendance_events": 1,
    }


def test_sqlite_to_postgres_migration_preserves_data_and_sequences(tmp_path):
    source = _build_source_sqlite(tmp_path)
    reset_postgres(POSTGRES_URL)

    counts = migrate_sqlite_to_postgres(source, POSTGRES_URL, progress=lambda _line: None)
    assert counts == {
        "admins": 1,
        "students": 1,
        "face_templates": 1,
        "attendance_sessions": 1,
        "attendance_events": 1,
    }

    # The migrated database drives the API directly: the source admin signs in with
    # the original password, the student and session are visible, and new rows
    # continue after the imported ids (students 7 -> 8, face templates 3 -> 4, ...).
    settings = Settings(
        database_url=POSTGRES_URL,
        models_dir=SERVER_ROOT / "models",
        admin_dist=tmp_path / "missing-admin-dist",
        jwt_secret="test-secret-that-is-definitely-long-enough-for-hs256",
        admin_username="admin",
        admin_password="does-not-overwrite-an-existing-admin",
        admin_name="Ignored Bootstrap Name",
        timezone="Asia/Kolkata",
        kiosk_key=None,
    )
    with TestClient(create_app(settings)) as client:
        health = client.get("/api/health").json()
        assert health["database"] == "postgres"

        login = client.post(
            "/api/auth/login", json={"username": "ADMIN", "password": "source-password-123"}
        )
        assert login.status_code == 200, login.text
        assert login.json()["admin"]["display_name"] == "Source Admin"
        headers = {"Authorization": f"Bearer {login.json()['token']}"}

        students = client.get("/api/students", headers=headers).json()
        assert students["total"] == 1
        assert students["items"][0]["student_id"] == "EC-007"
        assert students["items"][0]["face_count"] == 1

        report = client.get(
            "/api/reports/attendance",
            params={"from": "2026-01-05", "to": "2026-01-05"},
            headers=headers,
        ).json()
        assert report["total"] == 1
        assert report["summary"]["avg_duration_seconds"] == 9000
        row = report["items"][0]
        assert row["student"]["student_id"] == "EC-007"
        assert row["duration_label"] == "2h 30m"
        assert row["status"] == "closed" and row["check_out_time"] is not None

        created = register_student(client, headers, student_id="CS-100", full_name="New Student")
        assert created.status_code == 201, created.text
        assert created.json()["id"] == 8

    # Imported passwords still verify, and a second plain run refuses to overwrite
    # existing rows unless --replace is given.
    with pytest.raises(RuntimeError, match="already contains Rollcall data"):
        migrate_sqlite_to_postgres(source, POSTGRES_URL, progress=lambda _line: None)
    again = migrate_sqlite_to_postgres(source, POSTGRES_URL, replace=True, progress=lambda _line: None)
    assert again == counts
