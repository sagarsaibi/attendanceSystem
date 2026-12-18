"""Vercel entrypoint: exposes the Rollcall FastAPI app from server/app/main.py.

Vercel's FastAPI preset loads the top-level ``app`` object from this file (it is
one of the entrypoint names Vercel looks for in the project root). Self-hosted
deployments keep using ``uvicorn app.main:app`` from the server/ folder.
"""

from __future__ import annotations

import sys
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent / "server"
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))

from app.main import app  # noqa: E402

__all__ = ["app"]
