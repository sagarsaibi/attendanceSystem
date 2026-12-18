from __future__ import annotations

import csv
import io
import math
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from ..attendance_service import serialize_session, student_card
from ..config import Settings
from ..database import Connection, Database, Row, like_pattern
from ..deps import get_current_admin, get_db, get_settings
from ..errors import api_error
from ..time_utils import (
    duration_seconds,
    format_duration,
    format_long_date,
    format_short_date,
    format_time,
    get_zone,
    iso_utc,
    local_date_str,
    now_utc,
    parse_date,
    parse_iso,
    week_ending,
)

router = APIRouter(prefix="/api/reports", tags=["reports"])

MAX_RANGE_DAYS = 366


def _parse_date_or_error(value: str | None, field: str) -> date | None:
    if value is None or value.strip() == "":
        return None
    try:
        return parse_date(value.strip(), field)
    except ValueError as exc:
        raise api_error(422, "validation_error", f"Use YYYY-MM-DD for the {field} date.") from exc


@router.get("/overview")
def overview(
    date_param: str | None = Query(default=None, alias="date"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    tz_name = settings.timezone
    zone = get_zone(tz_name)
    moment = now_utc()
    today = moment.astimezone(zone).date()
    selected = _parse_date_or_error(date_param, "date") or today
    selected_iso = selected.isoformat()

    with db.connection() as conn:
        active_students = conn.execute(
            "SELECT COUNT(*) AS n FROM students WHERE status = 'active'"
        ).fetchone()["n"]

        day_sessions = [
            dict(row)
            for row in conn.execute(
                "SELECT * FROM attendance_sessions WHERE attendance_date = ? ORDER BY check_in_at DESC",
                (selected_iso,),
            ).fetchall()
        ]
        present_today = len({row["student_id"] for row in day_sessions})
        completed = [row for row in day_sessions if row["check_out_at"]]
        durations = [
            duration_seconds(parse_iso(row["check_in_at"]), parse_iso(row["check_out_at"]))
            for row in completed
        ]
        avg_seconds = int(round(sum(durations) / len(durations))) if durations else None

        if selected == today:
            open_rows = conn.execute(
                "SELECT s.id AS session_id, s.attendance_date, s.check_in_at, st.id, st.student_id, "
                "st.full_name, st.department, st.year "
                "FROM attendance_sessions s JOIN students st ON st.id = s.student_id "
                "WHERE s.check_out_at IS NULL ORDER BY s.check_in_at DESC"
            ).fetchall()
        else:
            open_rows = conn.execute(
                "SELECT s.id AS session_id, s.attendance_date, s.check_in_at, st.id, st.student_id, "
                "st.full_name, st.department, st.year "
                "FROM attendance_sessions s JOIN students st ON st.id = s.student_id "
                "WHERE s.check_out_at IS NULL AND s.attendance_date = ? ORDER BY s.check_in_at DESC",
                (selected_iso,),
            ).fetchall()

        on_campus = []
        for row in open_rows:
            check_in = parse_iso(row["check_in_at"])
            on_campus.append(
                {
                    "session_id": row["session_id"],
                    "date": row["attendance_date"],
                    "check_in_at": row["check_in_at"],
                    "check_in_time": format_time(check_in, tz_name),
                    "student": student_card(row),
                }
            )

        event_rows = conn.execute(
            "SELECT e.id AS event_id, e.type, e.occurred_at, "
            "st.id, st.student_id, st.full_name, st.department, st.year "
            "FROM attendance_events e JOIN students st ON st.id = e.student_id "
            "ORDER BY e.id DESC LIMIT 12"
        ).fetchall()
        recent_activity = []
        for row in event_rows:
            occurred = parse_iso(row["occurred_at"])
            recent_activity.append(
                {
                    "event_id": row["event_id"],
                    "type": row["type"],
                    "occurred_at": row["occurred_at"],
                    "time": format_time(occurred, tz_name),
                    "date": local_date_str(occurred, tz_name),
                    "date_label": format_short_date(occurred.astimezone(zone).date()),
                    "student": student_card(row),
                }
            )

        days = week_ending(selected, 7)
        first_day, last_day = days[0].isoformat(), days[-1].isoformat()
        weekly_rows = conn.execute(
            "SELECT attendance_date, COUNT(*) AS sessions, COUNT(DISTINCT student_id) AS present "
            "FROM attendance_sessions WHERE attendance_date BETWEEN ? AND ? GROUP BY attendance_date",
            (first_day, last_day),
        ).fetchall()
        by_day = {row["attendance_date"]: row for row in weekly_rows}
        weekly = []
        for day in days:
            row = by_day.get(day.isoformat())
            weekly.append(
                {
                    "date": day.isoformat(),
                    "day_label": day.strftime("%a"),
                    "day_number": day.day,
                    "present": int(row["present"]) if row else 0,
                    "sessions": int(row["sessions"]) if row else 0,
                    "is_selected": day == selected,
                }
            )

    return {
        "date": selected_iso,
        "date_label": format_long_date(selected),
        "timezone": tz_name,
        "timezone_abbrev": moment.astimezone(zone).tzname() or tz_name,
        "generated_at": iso_utc(moment),
        "generated_time": format_time(moment, tz_name),
        "totals": {
            "active_students": int(active_students),
            "present_today": present_today,
            "on_campus_now": len(on_campus),
            "sessions_today": len(day_sessions),
            "completed_today": len(completed),
            "avg_duration_seconds": avg_seconds,
            "avg_duration_label": format_duration(avg_seconds),
        },
        "weekly": weekly,
        "recent_activity": recent_activity,
        "on_campus": on_campus,
    }


@dataclass
class ReportFilters:
    date_from: date
    date_to: date
    search: str
    status: str
    student_pk: int | None


def _filters(
    from_param: str | None,
    to_param: str | None,
    search: str,
    status: str,
    student_pk: int | None,
    settings: Settings,
) -> ReportFilters:
    today = now_utc().astimezone(get_zone(settings.timezone)).date()
    date_to = _parse_date_or_error(to_param, "to") or today
    date_from = _parse_date_or_error(from_param, "from") or (date_to - timedelta(days=6))
    if date_from > date_to:
        raise api_error(422, "validation_error", "The start date must be on or before the end date.")
    if (date_to - date_from).days + 1 > MAX_RANGE_DAYS:
        raise api_error(422, "validation_error", f"Choose a date range of {MAX_RANGE_DAYS} days or fewer.")
    return ReportFilters(
        date_from=date_from,
        date_to=date_to,
        search=search.strip(),
        status=status,
        student_pk=student_pk,
    )


def _where(filters: ReportFilters) -> tuple[str, list[Any]]:
    clauses = ["s.attendance_date >= ?", "s.attendance_date <= ?"]
    params: list[Any] = [filters.date_from.isoformat(), filters.date_to.isoformat()]
    if filters.student_pk is not None:
        clauses.append("s.student_id = ?")
        params.append(filters.student_pk)
    if filters.search:
        clauses.append(
            "(LOWER(st.full_name) LIKE LOWER(?) ESCAPE '\\' "
            "OR LOWER(st.student_id) LIKE LOWER(?) ESCAPE '\\')"
        )
        like = like_pattern(filters.search)
        params.extend([like, like])
    if filters.status == "open":
        clauses.append("s.check_out_at IS NULL")
    elif filters.status == "closed":
        clauses.append("s.check_out_at IS NOT NULL")
    return " WHERE " + " AND ".join(clauses), params


def _row_to_item(row: Row, tz_name: str) -> dict[str, Any]:
    session = serialize_session(row, tz_name)
    return {
        "session_id": session["session_id"],
        "date": session["date"],
        "date_label": format_short_date(date.fromisoformat(session["date"])),
        "student": student_card(row),
        "check_in_at": session["check_in_at"],
        "check_out_at": session["check_out_at"],
        "check_in_time": session["check_in_time"],
        "check_out_time": session["check_out_time"],
        "duration_seconds": session["duration_seconds"],
        "duration_label": session["duration_label"],
        "status": session["status"],
    }


def _summary(conn: Connection, where: str, params: list[Any]) -> dict[str, Any]:
    row = conn.execute(
        "SELECT COUNT(*) AS sessions, COUNT(DISTINCT s.student_id) AS students "
        "FROM attendance_sessions s JOIN students st ON st.id = s.student_id" + where,
        params,
    ).fetchone()
    # Average visit length is computed here in Python from the filtered closed
    # sessions. SQLite's julianday() and PostgreSQL's timestamp subtraction differ,
    # and timestamps are stored as portable ISO-8601 text, so parsing in Python keeps
    # one implementation for both backends.
    closed_rows = conn.execute(
        "SELECT s.check_in_at, s.check_out_at FROM attendance_sessions s "
        "JOIN students st ON st.id = s.student_id" + where + " AND s.check_out_at IS NOT NULL",
        params,
    ).fetchall()
    durations = [
        duration_seconds(parse_iso(item["check_in_at"]), parse_iso(item["check_out_at"]))
        for item in closed_rows
    ]
    avg_seconds = int(round(sum(durations) / len(durations))) if durations else None
    return {
        "sessions": int(row["sessions"]),
        "students": int(row["students"]),
        "avg_duration_seconds": avg_seconds,
        "avg_duration_label": format_duration(avg_seconds),
    }


@router.get("/attendance")
def attendance_report(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    student_pk: int | None = Query(default=None, alias="student_id", ge=1),
    search: str = Query(default="", max_length=80),
    status: str = Query(default="all", pattern="^(all|open|closed)$"),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=100),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    filters = _filters(from_param, to_param, search, status, student_pk, settings)
    where, params = _where(filters)
    base = (
        "SELECT s.id, s.attendance_date, s.check_in_at, s.check_out_at, s.created_at, "
        "st.id AS student_pk, st.student_id AS student_code, st.full_name, st.department, st.year "
        "FROM attendance_sessions s JOIN students st ON st.id = s.student_id"
    )
    with db.connection() as conn:
        summary = _summary(conn, where, params)
        rows = conn.execute(
            base + where + " ORDER BY s.check_in_at DESC, s.id DESC LIMIT ? OFFSET ?",
            [*params, limit, (page - 1) * limit],
        ).fetchall()

    total = summary["sessions"]
    moment = now_utc()
    return {
        "items": [_row_to_item(row, settings.timezone) for row in rows],
        "total": total,
        "page": page,
        "limit": limit,
        "pages": max(1, math.ceil(total / limit)),
        "summary": summary,
        "range": {
            "from": filters.date_from.isoformat(),
            "to": filters.date_to.isoformat(),
        },
        "timezone": settings.timezone,
        "timezone_abbrev": moment.astimezone(get_zone(settings.timezone)).tzname() or settings.timezone,
    }


def _safe_cell(value: Any) -> Any:
    if isinstance(value, str) and value and value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


@router.get("/attendance.csv")
def attendance_csv(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    student_pk: int | None = Query(default=None, alias="student_id", ge=1),
    search: str = Query(default="", max_length=80),
    status: str = Query(default="all", pattern="^(all|open|closed)$"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> StreamingResponse:
    filters = _filters(from_param, to_param, search, status, student_pk, settings)
    where, params = _where(filters)
    with db.connection() as conn:
        rows = conn.execute(
            "SELECT s.id, s.attendance_date, s.check_in_at, s.check_out_at, s.created_at, "
            "st.id AS student_pk, st.student_id AS student_code, st.full_name, st.department, st.year, st.email "
            "FROM attendance_sessions s JOIN students st ON st.id = s.student_id"
            + where
            + " ORDER BY s.check_in_at DESC, s.id DESC",
            params,
        ).fetchall()

    buffer = io.StringIO()
    buffer.write("\ufeff")
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Student ID",
            "Full name",
            "Email",
            "Department",
            "Year",
            "Date",
            "Check in",
            "Check out",
            "Duration (minutes)",
            "Status",
        ]
    )
    for row in rows:
        item = _row_to_item(row, settings.timezone)
        minutes = (
            str(int(round(item["duration_seconds"] / 60))) if item["duration_seconds"] is not None else ""
        )
        writer.writerow(
            [
                _safe_cell(row["student_code"]),
                _safe_cell(row["full_name"]),
                _safe_cell(row["email"] or ""),
                _safe_cell(row["department"] or ""),
                _safe_cell(row["year"] or ""),
                item["date"],
                item["check_in_time"],
                item["check_out_time"] or "",
                minutes,
                "On campus" if item["status"] == "open" else "Completed",
            ]
        )

    filename = f"attendance_{filters.date_from.isoformat()}_to_{filters.date_to.isoformat()}.csv"
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
