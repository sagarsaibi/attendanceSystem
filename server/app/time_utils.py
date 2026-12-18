from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def get_zone(tz_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError as exc:
        raise RuntimeError(f"Unknown APP_TIMEZONE: {tz_name}") from exc


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime) -> str:
    """Serialize an aware datetime as ISO-8601 with an explicit offset."""
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds")


def parse_iso(value: str) -> datetime:
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def local_date_str(dt: datetime, tz_name: str) -> str:
    return dt.astimezone(get_zone(tz_name)).date().isoformat()


def format_time(dt: datetime, tz_name: str) -> str:
    local = dt.astimezone(get_zone(tz_name))
    label = local.strftime("%I:%M %p")
    return label[1:] if label.startswith("0") else label


def format_long_date(day: date) -> str:
    return f"{day.strftime('%A')}, {day.day} {day.strftime('%B %Y')}"


def format_short_date(day: date) -> str:
    return f"{day.strftime('%a')}, {day.day} {day.strftime('%b')}"


def format_duration(seconds: int | float | None) -> str | None:
    if seconds is None:
        return None
    total_minutes = max(0, int(round(seconds / 60)))
    hours, minutes = divmod(total_minutes, 60)
    if hours and minutes:
        return f"{hours}h {minutes}m"
    if hours:
        return f"{hours}h"
    return f"{minutes}m"


def duration_seconds(start: datetime, end: datetime) -> int:
    return max(0, int(round((end - start).total_seconds())))


def parse_date(value: str, field: str = "date") -> date:
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{field} must be a date in YYYY-MM-DD format") from exc


def week_ending(day: date, length: int = 7) -> list[date]:
    return [day - timedelta(days=offset) for offset in range(length - 1, -1, -1)]
