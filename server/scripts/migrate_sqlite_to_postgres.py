#!/usr/bin/env python3
"""Copy an existing Rollcall SQLite database into PostgreSQL.

Run from the server/ folder with the PostgreSQL requirements installed
(``pip install -r requirements-postgres.txt``):

    export DATABASE_URL=postgresql://rollcall:secret@localhost:5432/rollcall
    python scripts/migrate_sqlite_to_postgres.py --sqlite data/attendance.db

Preview the row counts without writing anything:

    python scripts/migrate_sqlite_to_postgres.py --sqlite data/attendance.db --dry-run

If the target already holds Rollcall rows the script refuses to run; pass
``--replace`` to clear the target tables first. After migrating, start the
server with the same DATABASE_URL and check ``GET /api/health`` reports
``"database": "postgres"``.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

SERVER_ROOT = Path(__file__).resolve().parents[1]
if str(SERVER_ROOT) not in sys.path:
    sys.path.insert(0, str(SERVER_ROOT))

from app.database import normalize_postgres_url  # noqa: E402
from app.migrate import migrate_sqlite_to_postgres  # noqa: E402


def _resolve_sqlite(raw: str) -> Path:
    path = Path(raw).expanduser()
    return path if path.is_absolute() else (Path.cwd() / path).resolve()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Copy Rollcall data (admins, students, faces, attendance) from SQLite into PostgreSQL."
    )
    parser.add_argument(
        "--sqlite",
        default=str(SERVER_ROOT / "data" / "attendance.db"),
        help="Path to the source SQLite database (default: server/data/attendance.db).",
    )
    parser.add_argument(
        "--postgres",
        default=None,
        help="Target PostgreSQL URL. Defaults to the DATABASE_URL environment variable.",
    )
    parser.add_argument(
        "--replace",
        action="store_true",
        help="Delete rows already present in the target Rollcall tables before copying.",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Only count rows in the SQLite file and print them; do not connect or write.",
    )
    args = parser.parse_args(argv)

    sqlite_path = _resolve_sqlite(args.sqlite)
    if not sqlite_path.is_file():
        print(f"error: SQLite database not found at {sqlite_path}", file=sys.stderr)
        return 2

    postgres_url: str | None = None
    if not args.dry_run:
        postgres_url = args.postgres or os.getenv("DATABASE_URL")
        if not postgres_url:
            print(
                "error: pass --postgres postgresql://user:password@host:5432/database "
                "or set DATABASE_URL in the environment.",
                file=sys.stderr,
            )
            return 2
        try:
            normalize_postgres_url(postgres_url)
        except ValueError as exc:
            print(f"error: {exc}", file=sys.stderr)
            return 2

    try:
        migrate_sqlite_to_postgres(
            sqlite_path,
            postgres_url,
            replace=args.replace,
            dry_run=args.dry_run,
            progress=lambda line: print(line, flush=True),
        )
    except Exception as exc:  # noqa: BLE001 - turn every failure into a clear operator message
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
