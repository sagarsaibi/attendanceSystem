from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from fastapi.concurrency import run_in_threadpool

from ..config import Settings
from ..database import Connection, Database, IntegrityError, Row, like_pattern
from ..deps import get_current_admin, get_db, get_face_engine, get_settings
from ..errors import api_error
from ..face import FaceEngine, FaceEngineError
from ..schemas import StudentUpdate
from ..time_utils import iso_utc, now_utc

router = APIRouter(prefix="/api/students", tags=["students"])

STUDENT_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{1,29}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")

STUDENT_SELECT = """
SELECT s.*, (SELECT COUNT(*) FROM face_templates ft WHERE ft.student_id = s.id) AS face_count
FROM students s
"""


def student_public(row: Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "student_id": row["student_id"],
        "full_name": row["full_name"],
        "email": row["email"],
        "department": row["department"],
        "year": row["year"],
        "status": row["status"],
        "face_count": row.get("face_count", 0),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _clean_required(value: str | None, field_label: str, max_len: int) -> str:
    cleaned = re.sub(r"\s+", " ", (value or "").strip())
    if not cleaned:
        raise api_error(422, "validation_error", f"{field_label} is required.")
    if len(cleaned) > max_len:
        raise api_error(422, "validation_error", f"{field_label} must be {max_len} characters or fewer.")
    return cleaned


def _clean_optional(value: str | None, field_label: str, max_len: int) -> str | None:
    cleaned = re.sub(r"\s+", " ", (value or "").strip())
    if not cleaned:
        return None
    if len(cleaned) > max_len:
        raise api_error(422, "validation_error", f"{field_label} must be {max_len} characters or fewer.")
    return cleaned


def _validate_email(value: str | None) -> str | None:
    email = _clean_optional(value, "Email", 120)
    if email is None:
        return None
    email = email.lower()
    if not EMAIL_RE.match(email):
        raise api_error(422, "validation_error", "Enter a valid email address, or leave it blank.")
    return email


def _validate_student_id(value: str) -> str:
    cleaned = (value or "").strip()
    if not STUDENT_ID_RE.match(cleaned):
        raise api_error(
            422,
            "validation_error",
            "Student ID must be 2 to 30 characters using letters, numbers, dots, dashes or underscores.",
        )
    return cleaned


async def _read_upload(upload: UploadFile, settings: Settings) -> bytes:
    data = await upload.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise api_error(
            413,
            "file_too_large",
            f"That photo is larger than {settings.max_upload_mb} MB. Use a smaller photo or lower the camera quality.",
        )
    if not data:
        raise api_error(422, "invalid_image", "No photo was received. Take or choose a photo and try again.")
    return data


async def _extract_embedding(engine: FaceEngine, data: bytes) -> list[float]:
    try:
        result = await run_in_threadpool(engine.analyze, data)
    except FaceEngineError as exc:
        status = 503 if exc.code == "recognition_unavailable" else 422
        raise api_error(status, exc.code, exc.message) from exc
    return result.embedding


def _get_student(conn: Connection, student_pk: int) -> dict[str, Any] | None:
    row = conn.execute(STUDENT_SELECT + " WHERE s.id = ?", (student_pk,)).fetchone()
    return student_public(row) if row else None


@router.get("")
def list_students(
    search: str = Query(default="", max_length=80),
    status: str = Query(default="all", pattern="^(all|active|inactive)$"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=100),
    db: Database = Depends(get_db),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    where: list[str] = []
    params: list[Any] = []
    term = search.strip()
    if term:
        where.append(
            "(LOWER(s.full_name) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(s.student_id) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(COALESCE(s.email, '')) LIKE LOWER(?) ESCAPE '\\')"
        )
        like = like_pattern(term)
        params.extend([like, like, like])
    if status != "all":
        where.append("s.status = ?")
        params.append(status)
    clause = (" WHERE " + " AND ".join(where)) if where else ""

    with db.connection() as conn:
        total = conn.execute(
            "SELECT COUNT(*) AS n FROM students s" + clause, params
        ).fetchone()["n"]
        rows = conn.execute(
            STUDENT_SELECT
            + clause
            + " ORDER BY s.id DESC LIMIT ? OFFSET ?",
            [*params, limit, (page - 1) * limit],
        ).fetchall()
        counts = conn.execute(
            "SELECT "
            "SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active, "
            "SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS inactive "
            "FROM students"
        ).fetchone()

    return {
        "items": [student_public(row) for row in rows],
        "total": total,
        "page": page,
        "limit": limit,
        "total_active": int(counts["active"] or 0),
        "total_inactive": int(counts["inactive"] or 0),
    }


@router.post("", status_code=201)
async def create_student(
    student_id: str = Form(...),
    full_name: str = Form(...),
    email: str | None = Form(default=None),
    department: str | None = Form(default=None),
    year: str | None = Form(default=None),
    photo: UploadFile = File(...),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    engine: FaceEngine = Depends(get_face_engine),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    sid = _validate_student_id(student_id)
    name = _clean_required(full_name, "Full name", 80)
    if len(name) < 2:
        raise api_error(422, "validation_error", "Full name must be at least 2 characters.")
    email_value = _validate_email(email)
    department_value = _clean_optional(department, "Department", 80)
    year_value = _clean_optional(year, "Year or class", 40)

    with db.connection() as conn:
        existing = conn.execute(
            "SELECT id FROM students WHERE LOWER(student_id) = LOWER(?)", (sid,)
        ).fetchone()
    if existing:
        raise api_error(409, "duplicate_student_id", f"Student ID {sid} is already registered.")

    data = await _read_upload(photo, settings)
    embedding = await _extract_embedding(engine, data)

    now = iso_utc(now_utc())
    try:
        with db.transaction() as conn:
            inserted = conn.execute(
                "INSERT INTO students (student_id, full_name, email, department, year, status, created_at, updated_at) "
                "VALUES (?, ?, ?, ?, ?, 'active', ?, ?) RETURNING id",
                (sid, name, email_value, department_value, year_value, now, now),
            ).fetchone()
            student_pk = int(inserted["id"])
            conn.execute(
                "INSERT INTO face_templates (student_id, embedding, created_at) VALUES (?, ?, ?)",
                (student_pk, json.dumps(embedding), now),
            )
            created = _get_student(conn, student_pk)
    except IntegrityError as exc:
        raise api_error(409, "duplicate_student_id", f"Student ID {sid} is already registered.") from exc
    return created  # type: ignore[return-value]


@router.get("/{student_pk}")
def get_student(
    student_pk: int,
    db: Database = Depends(get_db),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    with db.connection() as conn:
        student = _get_student(conn, student_pk)
    if student is None:
        raise api_error(404, "student_not_found", "That student could not be found.")
    return student


@router.patch("/{student_pk}")
def update_student(
    student_pk: int,
    payload: StudentUpdate,
    db: Database = Depends(get_db),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    updates: list[str] = []
    params: list[Any] = []
    fields = payload.model_fields_set

    if "full_name" in fields:
        if payload.full_name is None:
            raise api_error(422, "validation_error", "Full name cannot be blank.")
        name = _clean_required(payload.full_name, "Full name", 80)
        if len(name) < 2:
            raise api_error(422, "validation_error", "Full name must be at least 2 characters.")
        updates.append("full_name = ?")
        params.append(name)
    if "email" in fields:
        updates.append("email = ?")
        params.append(_validate_email(payload.email))
    if "department" in fields:
        updates.append("department = ?")
        params.append(_clean_optional(payload.department, "Department", 80))
    if "year" in fields:
        updates.append("year = ?")
        params.append(_clean_optional(payload.year, "Year or class", 40))
    if "status" in fields and payload.status is not None:
        updates.append("status = ?")
        params.append(payload.status)

    with db.transaction() as conn:
        existing = conn.execute("SELECT id FROM students WHERE id = ?", (student_pk,)).fetchone()
        if existing is None:
            raise api_error(404, "student_not_found", "That student could not be found.")
        if updates:
            updates.append("updated_at = ?")
            params.append(iso_utc(now_utc()))
            params.append(student_pk)
            conn.execute(f"UPDATE students SET {', '.join(updates)} WHERE id = ?", params)
        student = _get_student(conn, student_pk)
    return student  # type: ignore[return-value]


@router.put("/{student_pk}/face")
async def replace_face(
    student_pk: int,
    photo: UploadFile = File(...),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    engine: FaceEngine = Depends(get_face_engine),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    with db.connection() as conn:
        existing = conn.execute("SELECT id FROM students WHERE id = ?", (student_pk,)).fetchone()
    if existing is None:
        raise api_error(404, "student_not_found", "That student could not be found.")

    data = await _read_upload(photo, settings)
    embedding = await _extract_embedding(engine, data)

    now = iso_utc(now_utc())
    with db.transaction() as conn:
        if conn.execute("SELECT id FROM students WHERE id = ?", (student_pk,)).fetchone() is None:
            raise api_error(404, "student_not_found", "That student could not be found.")
        conn.execute("DELETE FROM face_templates WHERE student_id = ?", (student_pk,))
        conn.execute(
            "INSERT INTO face_templates (student_id, embedding, created_at) VALUES (?, ?, ?)",
            (student_pk, json.dumps(embedding), now),
        )
        conn.execute("UPDATE students SET updated_at = ? WHERE id = ?", (now, student_pk))
        student = _get_student(conn, student_pk)
    return student  # type: ignore[return-value]


@router.delete("/{student_pk}", status_code=204)
def delete_student(
    student_pk: int,
    db: Database = Depends(get_db),
    _admin: dict = Depends(get_current_admin),
) -> Response:
    with db.transaction() as conn:
        cursor = conn.execute("DELETE FROM students WHERE id = ?", (student_pk,))
        if cursor.rowcount == 0:
            raise api_error(404, "student_not_found", "That student could not be found.")
    return Response(status_code=204)
