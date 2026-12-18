"""One-way copy of Rollcall data from SQLite into PostgreSQL.

The API runs on either backend through ``app/database.py``. This module moves an
existing SQLite database (admins, students, face templates, attendance sessions
and events) into a PostgreSQL database, keeping primary keys, password hashes
and timestamps intact, then resets the identity sequences so new rows continue
after the imported IDs. It runs in a single transaction on the target.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path
from typing import Callable

from .database import Database

# Insertion order respects foreign keys. Column names are explicit so SQLite files
# created by older builds (same tables, possibly different constraints or index
# names) copy cleanly.
TABLES: list[tuple[str, list[str]]] = [
    ("admins", ["id", "username", "password_hash", "display_name", "created_at"]),
    (
        "students",
        [
            "id",
            "student_id",
            "full_name",
            "email",
            "department",
            "year",
            "status",
            "created_at",
            "updated_at",
        ],
    ),
    ("face_templates", ["id", "student_id", "embedding", "created_at"]),
    (
        "attendance_sessions",
        [
            "id",
            "student_id",
            "attendance_date",
            "check_in_at",
            "check_out_at",
            "check_in_similarity",
            "check_out_similarity",
            "created_at",
        ],
    ),
    (
        "attendance_events",
        [
            "id",
            "student_id",
            "session_id",
            "type",
            "occurred_at",
            "similarity",
            "created_at",
        ],
    ),
]

TABLE_NAMES: list[str] = [name for name, _ in TABLES]


def _open_sqlite_readonly(sqlite_path: Path) -> sqlite3.Connection:
    uri = f"{sqlite_path.resolve().as_uri()}?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    conn.row_factory = sqlite3.Row
    return conn


def _check_source(conn: sqlite3.Connection) -> None:
    tables = {
        row["name"]
        for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    }
    missing = [name for name in TABLE_NAMES if name not in tables]
    if missing:
        raise RuntimeError(
            "That SQLite file does not look like a Rollcall database; missing tables: "
            + ", ".join(missing)
        )


def _read_table(conn: sqlite3.Connection, table: str, columns: list[str]) -> list[sqlite3.Row]:
    column_sql = ", ".join(columns)
    return conn.execute(f"SELECT {column_sql} FROM {table} ORDER BY id").fetchall()


def migrate_sqlite_to_postgres(
    sqlite_path: Path,
    postgres_url: str | None,
    *,
    replace: bool = False,
    dry_run: bool = False,
    progress: Callable[[str], None] = print,
) -> dict[str, int]:
    """Copy every Rollcall table from ``sqlite_path`` into PostgreSQL.

    Returns a ``{table: rows_copied}`` mapping. With ``dry_run=True`` only the
    source is read and counted; nothing is written and ``postgres_url`` may be
    None. Existing rows in the target make the migration refuse to run unless
    ``replace=True``, which deletes the target's Rollcall rows first. Raises
    RuntimeError/ValueError/OSError with an operator-facing message on failure.
    """
    source_path = Path(sqlite_path).expanduser()
    if not source_path.is_file():
        raise FileNotFoundError(f"SQLite database not found at {source_path}")

    source = _open_sqlite_readonly(source_path)
    try:
        _check_source(source)

        if dry_run:
            counts: dict[str, int] = {}
            for table, _ in TABLES:
                count = int(source.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])
                counts[table] = count
                progress(f"source {table}: {count} row{'s' if count != 1 else ''}")
            progress(f"Dry run only: read {source_path} and wrote nothing.")
            return counts

        if not postgres_url:
            raise ValueError(
                "A PostgreSQL URL is required (--postgres postgresql://... or DATABASE_URL)."
            )
        target = Database(url=postgres_url)
        if target.backend != "postgres":  # pragma: no cover - guarded by URL validation
            raise ValueError("The migration target must be a PostgreSQL database.")
        target.init_schema()
        progress(f"Source: {source_path}")
        progress(f"Target: {target.description}")

        with target.transaction() as conn:
            existing = {
                table: int(conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])
                for table in TABLE_NAMES
            }
            if any(existing.values()):
                if not replace:
                    summary = ", ".join(f"{name}={count}" for name, count in existing.items() if count)
                    raise RuntimeError(
                        "The target database already contains Rollcall data ("
                        + summary
                        + "). Re-run with --replace to clear those tables first, or point at an empty database."
                    )
                for table in reversed(TABLE_NAMES):
                    conn.execute(f"DELETE FROM {table}")
                progress("Cleared existing rows in the target tables (--replace).")

            copied: dict[str, int] = {}
            for table, columns in TABLES:
                rows = _read_table(source, table, columns)
                if rows:
                    column_sql = ", ".join(columns)
                    placeholders = ", ".join(["?"] * len(columns))
                    conn.executemany(
                        f"INSERT INTO {table} ({column_sql}) VALUES ({placeholders})",
                        [tuple(row[column] for column in columns) for row in rows],
                    )
                target_count = int(conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])
                source_count = int(source.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()["n"])
                if target_count != source_count:
                    raise RuntimeError(
                        f"Row count mismatch for {table}: source has {source_count}, target has {target_count}."
                    )
                copied[table] = source_count
                progress(f"copied {table}: {source_count} row{'s' if source_count != 1 else ''}")

            # Continue identity sequences after the imported ids. pg_get_serial_sequence
            # resolves the sequence behind both serial and identity columns.
            for table in TABLE_NAMES:
                conn.execute(
                    "SELECT setval(pg_get_serial_sequence(?, 'id'), COALESCE(MAX(id), 1), "
                    "MAX(id) IS NOT NULL) AS value FROM " + table,
                    (table,),
                )

        total = sum(copied.values())
        progress(f"Migration complete: {total} rows copied into {target.description}.")
        return copied
    finally:
        source.close()
