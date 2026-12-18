from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from typing import Any

import numpy as np

from .config import Settings
from .database import Connection, Database, Row
from .face import cosine_similarity
from .time_utils import (
    duration_seconds,
    format_duration,
    format_time,
    iso_utc,
    local_date_str,
    now_utc,
    parse_iso,
)


def student_card(row: Row) -> dict[str, Any]:
    # Session joins alias the student code as student_code so it does not collide
    # with attendance_sessions.student_id (the numeric primary key).
    return {
        "id": row["student_pk"] if "student_pk" in row else row["id"],
        "student_id": row["student_code"] if "student_code" in row else row["student_id"],
        "full_name": row["full_name"],
        "department": row["department"],
        "year": row["year"],
    }


def serialize_session(row: Row, tz_name: str) -> dict[str, Any]:
    check_in = parse_iso(row["check_in_at"])
    check_out = parse_iso(row["check_out_at"]) if row["check_out_at"] else None
    duration = duration_seconds(check_in, check_out) if check_out else None
    return {
        "session_id": row["id"],
        "date": row["attendance_date"],
        "check_in_at": row["check_in_at"],
        "check_out_at": row["check_out_at"],
        "check_in_time": format_time(check_in, tz_name),
        "check_out_time": format_time(check_out, tz_name) if check_out else None,
        "duration_seconds": duration,
        "duration_label": format_duration(duration),
        "status": "closed" if check_out else "open",
    }


def recognize_student(
    conn: Connection, embedding: list[float], settings: Settings
) -> tuple[dict[str, Any] | None, float | None]:
    """Find the single best matching active student, or return no match."""
    rows = conn.execute(
        "SELECT s.*, ft.embedding AS template_embedding "
        "FROM face_templates ft JOIN students s ON s.id = ft.student_id "
        "WHERE s.status = 'active'"
    ).fetchall()
    if not rows:
        return None, None

    query = np.asarray(embedding, dtype=np.float32)
    best_by_student: dict[int, tuple[float, dict[str, Any]]] = {}
    for row in rows:
        try:
            template = np.asarray(json.loads(row["template_embedding"]), dtype=np.float32)
        except (TypeError, ValueError, json.JSONDecodeError):
            continue
        if template.shape != query.shape:
            continue
        score = cosine_similarity(query, template)
        student_pk = int(row["id"])
        if student_pk not in best_by_student or score > best_by_student[student_pk][0]:
            best_by_student[student_pk] = (score, dict(row))

    if not best_by_student:
        return None, None

    ranked = sorted(best_by_student.values(), key=lambda pair: pair[0], reverse=True)
    top_score, top_row = ranked[0]
    if top_score < settings.match_threshold:
        return None, None
    if len(ranked) > 1 and (top_score - ranked[1][0]) < settings.match_margin:
        return None, None
    return top_row, top_score


@dataclass
class ScanOutcome:
    action: str
    duplicate: bool
    session: dict[str, Any]
    student: dict[str, Any]


def toggle_attendance(
    db: Database,
    settings: Settings,
    student_row: dict[str, Any],
    similarity: float,
    now: datetime | None = None,
) -> ScanOutcome:
    """Check a student in, or out if they already have an open session.

    Scans inside the duplicate window return the previous event without changing state,
    so a double tap cannot flip check-in straight to check-out.
    """
    moment = now or now_utc()
    now_iso = iso_utc(moment)
    tz_name = settings.timezone
    day = local_date_str(moment, tz_name)

    with db.transaction() as conn:
        if conn.backend == "postgres":
            # SQLite's BEGIN IMMEDIATE already serialises every writer. On PostgreSQL,
            # lock this student's row so two scanners tapping at once cannot both see
            # "no open session" and open one.
            conn.execute("SELECT id FROM students WHERE id = ? FOR UPDATE", (student_row["id"],))

        last_event = conn.execute(
            "SELECT session_id, type, occurred_at FROM attendance_events "
            "WHERE student_id = ? ORDER BY id DESC LIMIT 1",
            (student_row["id"],),
        ).fetchone()

        if last_event is not None:
            elapsed = (moment - parse_iso(last_event["occurred_at"])).total_seconds()
            if elapsed < settings.duplicate_window_seconds:
                session = conn.execute(
                    "SELECT * FROM attendance_sessions WHERE id = ?",
                    (last_event["session_id"],),
                ).fetchone()
                return ScanOutcome(
                    action=last_event["type"],
                    duplicate=True,
                    session=dict(session),
                    student=student_row,
                )

        open_session = conn.execute(
            "SELECT * FROM attendance_sessions WHERE student_id = ? AND check_out_at IS NULL "
            "ORDER BY id DESC LIMIT 1",
            (student_row["id"],),
        ).fetchone()

        if open_session is not None:
            conn.execute(
                "UPDATE attendance_sessions SET check_out_at = ?, check_out_similarity = ? WHERE id = ?",
                (now_iso, similarity, open_session["id"]),
            )
            conn.execute(
                "INSERT INTO attendance_events (student_id, session_id, type, occurred_at, similarity, created_at) "
                "VALUES (?, ?, 'check_out', ?, ?, ?)",
                (student_row["id"], open_session["id"], now_iso, similarity, now_iso),
            )
            session_id = open_session["id"]
            action = "check_out"
        else:
            inserted = conn.execute(
                "INSERT INTO attendance_sessions "
                "(student_id, attendance_date, check_in_at, check_in_similarity, created_at) "
                "VALUES (?, ?, ?, ?, ?) RETURNING id",
                (student_row["id"], day, now_iso, similarity, now_iso),
            ).fetchone()
            session_id = int(inserted["id"])
            conn.execute(
                "INSERT INTO attendance_events (student_id, session_id, type, occurred_at, similarity, created_at) "
                "VALUES (?, ?, 'check_in', ?, ?, ?)",
                (student_row["id"], session_id, now_iso, similarity, now_iso),
            )
            action = "check_in"

        session = conn.execute(
            "SELECT * FROM attendance_sessions WHERE id = ?", (session_id,)
        ).fetchone()
        return ScanOutcome(
            action=action,
            duplicate=False,
            session=dict(session),
            student=student_row,
        )


def scan_success_payload(
    outcome: ScanOutcome, similarity: float, settings: Settings
) -> dict[str, Any]:
    student = student_card(outcome.student)
    first = student["full_name"].split(" ")[0]
    session = serialize_session(outcome.session, settings.timezone)
    if outcome.action == "check_in":
        message = f"Welcome, {first}. You're checked in."
        if outcome.duplicate:
            message = f"You're already checked in, {first}."
    else:
        message = f"Goodbye, {first}. You're checked out."
        if outcome.duplicate:
            message = f"You're already checked out, {first}."
    return {
        "result": "success",
        "duplicate": outcome.duplicate,
        "action": outcome.action,
        "message": message,
        "student": student,
        "attendance": session,
        "similarity": round(float(similarity), 4),
    }
