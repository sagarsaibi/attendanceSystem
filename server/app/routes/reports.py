from __future__ import annotations

import csv
import io
import math
import re
from dataclasses import dataclass, field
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


def _date_bounds(
    from_param: str | None, to_param: str | None, settings: Settings
) -> tuple[date, date]:
    today = now_utc().astimezone(get_zone(settings.timezone)).date()
    date_to = _parse_date_or_error(to_param, "to") or today
    date_from = _parse_date_or_error(from_param, "from") or (date_to - timedelta(days=6))
    if date_from > date_to:
        raise api_error(422, "validation_error", "The start date must be on or before the end date.")
    if (date_to - date_from).days + 1 > MAX_RANGE_DAYS:
        raise api_error(422, "validation_error", f"Choose a date range of {MAX_RANGE_DAYS} days or fewer.")
    return date_from, date_to


def _filters(
    from_param: str | None,
    to_param: str | None,
    search: str,
    status: str,
    student_pk: int | None,
    settings: Settings,
) -> ReportFilters:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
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
    return _csv_stream(buffer, filename)


# ---------- Attendance breakdowns: by student, by department, by year ----------

NOT_SPECIFIED = "Not specified"


def _csv_stream(buffer: io.StringIO, filename: str) -> StreamingResponse:
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def _duration_minutes(seconds: int | None) -> str:
    return "" if seconds is None else str(int(round(seconds / 60)))


@dataclass
class AttendanceStats:
    """Per-student totals inside the selected date range, computed from session rows."""

    sessions: int = 0
    days: set[str] = field(default_factory=set)
    completed_sessions: int = 0
    open_sessions: int = 0
    total_seconds: int = 0
    durations: list[int] = field(default_factory=list)
    last_check_in_at: str | None = None

    def add(self, session: Row) -> None:
        self.sessions += 1
        self.days.add(str(session["attendance_date"]))
        check_in = parse_iso(session["check_in_at"])
        if self.last_check_in_at is None or check_in > parse_iso(self.last_check_in_at):
            self.last_check_in_at = session["check_in_at"]
        if session["check_out_at"]:
            seconds = duration_seconds(check_in, parse_iso(session["check_out_at"]))
            self.completed_sessions += 1
            self.total_seconds += seconds
            self.durations.append(seconds)
        else:
            self.open_sessions += 1

    @property
    def avg_seconds(self) -> int | None:
        if not self.durations:
            return None
        return int(round(sum(self.durations) / len(self.durations)))


def _stats_by_student(
    conn: Connection, date_from: date, date_to: date
) -> tuple[list[Row], dict[int, AttendanceStats]]:
    # Aggregation happens in Python from two small indexed reads so the same code
    # runs unchanged on SQLite and PostgreSQL (no dialect-specific date maths or
    # GROUP BY quirks) and students with zero visits still get a row.
    students = conn.execute(
        "SELECT id, student_id, full_name, email, department, year, status FROM students ORDER BY id"
    ).fetchall()
    session_rows = conn.execute(
        "SELECT student_id, attendance_date, check_in_at, check_out_at FROM attendance_sessions "
        "WHERE attendance_date >= ? AND attendance_date <= ? ORDER BY check_in_at ASC, id ASC",
        (date_from.isoformat(), date_to.isoformat()),
    ).fetchall()
    by_student: dict[int, list[Row]] = {}
    for session in session_rows:
        by_student.setdefault(int(session["student_id"]), []).append(session)
    stats: dict[int, AttendanceStats] = {}
    for student in students:
        item = AttendanceStats()
        for session in by_student.get(int(student["id"]), []):
            item.add(session)
        stats[int(student["id"])] = item
    return students, stats


def _summary_figures(items: list[AttendanceStats]) -> dict[str, Any]:
    durations = [seconds for item in items for seconds in item.durations]
    total_seconds = sum(item.total_seconds for item in items)
    avg_seconds = int(round(sum(durations) / len(durations))) if durations else None
    return {
        "students": len(items),
        "present_students": sum(1 for item in items if item.sessions > 0),
        "sessions": sum(item.sessions for item in items),
        "completed_sessions": sum(item.completed_sessions for item in items),
        "open_sessions": sum(item.open_sessions for item in items),
        "total_seconds": total_seconds,
        "total_duration_label": format_duration(total_seconds),
        "avg_seconds": avg_seconds,
        "avg_duration_label": format_duration(avg_seconds),
    }


def _report_meta(date_from: date, date_to: date, settings: Settings) -> dict[str, Any]:
    moment = now_utc()
    zone = get_zone(settings.timezone)
    return {
        "range": {"from": date_from.isoformat(), "to": date_to.isoformat()},
        "timezone": settings.timezone,
        "timezone_abbrev": moment.astimezone(zone).tzname() or settings.timezone,
    }


def _student_rows(
    students: list[Row],
    stats: dict[int, AttendanceStats],
    search: str,
    tz_name: str,
) -> list[dict[str, Any]]:
    zone = get_zone(tz_name)
    term = search.strip().lower()
    rows: list[dict[str, Any]] = []
    for student in students:
        if term and not (
            term in str(student["full_name"]).lower()
            or term in str(student["student_id"]).lower()
            or term in str(student["email"] or "").lower()
        ):
            continue
        item = stats[int(student["id"])]
        last_seen = parse_iso(item.last_check_in_at) if item.last_check_in_at else None
        rows.append(
            {
                "student": student_card(student),
                "status": student["status"],
                "sessions": item.sessions,
                "days_present": len(item.days),
                "completed_sessions": item.completed_sessions,
                "open_sessions": item.open_sessions,
                "on_campus": item.open_sessions > 0,
                "total_seconds": item.total_seconds,
                "total_duration_label": format_duration(item.total_seconds),
                "avg_seconds": item.avg_seconds,
                "avg_duration_label": format_duration(item.avg_seconds),
                "last_seen_at": item.last_check_in_at,
                "last_seen_date": local_date_str(last_seen, tz_name) if last_seen else None,
                "last_seen_date_label": format_short_date(last_seen.astimezone(zone).date()) if last_seen else None,
                "last_seen_time": format_time(last_seen, tz_name) if last_seen else None,
            }
        )
    rows.sort(
        key=lambda row: (
            -row["sessions"],
            -row["total_seconds"],
            row["student"]["full_name"].lower(),
            row["student"]["id"],
        )
    )
    return rows


def _group_report(
    conn: Connection, date_from: date, date_to: date, group_by: str
) -> dict[str, Any]:
    students, stats = _stats_by_student(conn, date_from, date_to)
    buckets: dict[str, list[Row]] = {}
    for student in students:
        label = re.sub(r"\s+", " ", str(student[group_by] or "").strip()) or NOT_SPECIFIED
        buckets.setdefault(label, []).append(student)
    items: list[dict[str, Any]] = []
    all_stats: list[AttendanceStats] = []
    for label, members in buckets.items():
        member_stats = [stats[int(member["id"])] for member in members]
        all_stats.extend(member_stats)
        figures = _summary_figures(member_stats)
        items.append(
            {
                "label": label,
                "students": figures["students"],
                "active_students": sum(1 for member in members if member["status"] == "active"),
                "present_students": figures["present_students"],
                "sessions": figures["sessions"],
                "completed_sessions": figures["completed_sessions"],
                "open_sessions": figures["open_sessions"],
                "total_seconds": figures["total_seconds"],
                "total_duration_label": figures["total_duration_label"],
                "avg_seconds": figures["avg_seconds"],
                "avg_duration_label": figures["avg_duration_label"],
            }
        )
    items.sort(
        key=lambda item: (
            -item["present_students"],
            -item["sessions"],
            -item["total_seconds"],
            item["label"].lower(),
        )
    )
    summary = _summary_figures(all_stats)
    summary["groups"] = len(items)
    summary["active_students"] = sum(item["active_students"] for item in items)
    return {"group_by": group_by, "items": items, "summary": summary}


@router.get("/by-student")
def attendance_by_student(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    search: str = Query(default="", max_length=80),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=10, ge=1, le=100),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    with db.connection() as conn:
        students, stats = _stats_by_student(conn, date_from, date_to)
    rows = _student_rows(students, stats, search, settings.timezone)
    total = len(rows)
    start = (page - 1) * limit
    summary = _summary_figures([stats[int(row["student"]["id"])] for row in rows])
    return {
        "items": rows[start : start + limit],
        "total": total,
        "page": page,
        "limit": limit,
        "pages": max(1, math.ceil(total / limit)),
        "summary": summary,
        **_report_meta(date_from, date_to, settings),
    }


@router.get("/by-department")
def attendance_by_department(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    with db.connection() as conn:
        report = _group_report(conn, date_from, date_to, "department")
    return {**report, **_report_meta(date_from, date_to, settings)}


@router.get("/by-year")
def attendance_by_year(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> dict[str, Any]:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    with db.connection() as conn:
        report = _group_report(conn, date_from, date_to, "year")
    return {**report, **_report_meta(date_from, date_to, settings)}


@router.get("/by-student.csv")
def attendance_by_student_csv(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    search: str = Query(default="", max_length=80),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> StreamingResponse:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    with db.connection() as conn:
        students, stats = _stats_by_student(conn, date_from, date_to)
    rows = _student_rows(students, stats, search, settings.timezone)
    buffer = io.StringIO()
    buffer.write("\ufeff")
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "Student ID",
            "Full name",
            "Department",
            "Year",
            "Student status",
            "Sessions",
            "Days present",
            "On campus now",
            "Time on campus (minutes)",
            "Average visit (minutes)",
            "Last seen",
        ]
    )
    for row in rows:
        student = row["student"]
        last_seen = f"{row['last_seen_date']} {row['last_seen_time']}" if row["last_seen_at"] else ""
        writer.writerow(
            [
                _safe_cell(student["student_id"]),
                _safe_cell(student["full_name"]),
                _safe_cell(student["department"] or ""),
                _safe_cell(student["year"] or ""),
                row["status"],
                row["sessions"],
                row["days_present"],
                "Yes" if row["on_campus"] else "No",
                _duration_minutes(row["total_seconds"]),
                _duration_minutes(row["avg_seconds"]),
                last_seen,
            ]
        )
    filename = f"attendance_by_student_{date_from.isoformat()}_to_{date_to.isoformat()}.csv"
    return _csv_stream(buffer, filename)


def _group_csv_response(
    group_by: str, date_from: date, date_to: date, settings: Settings, db: Database
) -> StreamingResponse:
    with db.connection() as conn:
        report = _group_report(conn, date_from, date_to, group_by)
    buffer = io.StringIO()
    buffer.write("\ufeff")
    writer = csv.writer(buffer)
    heading = "Department" if group_by == "department" else "Year"
    writer.writerow(
        [
            heading,
            "Students",
            "Active students",
            "Students present",
            "Sessions",
            "Time on campus (minutes)",
            "Average visit (minutes)",
        ]
    )
    for item in report["items"]:
        writer.writerow(
            [
                _safe_cell(item["label"]),
                item["students"],
                item["active_students"],
                item["present_students"],
                item["sessions"],
                _duration_minutes(item["total_seconds"]),
                _duration_minutes(item["avg_seconds"]),
            ]
        )
    filename = f"attendance_by_{group_by}_{date_from.isoformat()}_to_{date_to.isoformat()}.csv"
    return _csv_stream(buffer, filename)


@router.get("/by-department.csv")
def attendance_by_department_csv(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> StreamingResponse:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    return _group_csv_response("department", date_from, date_to, settings, db)


@router.get("/by-year.csv")
def attendance_by_year_csv(
    from_param: str | None = Query(default=None, alias="from"),
    to_param: str | None = Query(default=None, alias="to"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    _admin: dict = Depends(get_current_admin),
) -> StreamingResponse:
    date_from, date_to = _date_bounds(from_param, to_param, settings)
    return _group_csv_response("year", date_from, date_to, settings, db)
