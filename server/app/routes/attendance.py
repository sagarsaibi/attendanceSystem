from __future__ import annotations

import hmac
from typing import Any

from fastapi import APIRouter, Depends, File, Header, UploadFile
from fastapi.concurrency import run_in_threadpool

from ..attendance_service import (
    recognize_student,
    scan_success_payload,
    toggle_attendance,
)
from ..config import Settings
from ..database import Database
from ..deps import get_db, get_face_engine, get_settings
from ..errors import api_error
from ..face import ERROR_COPY, FaceEngine, FaceEngineError

router = APIRouter(prefix="/api/attendance", tags=["attendance"])


@router.post("/scan")
async def scan_face(
    image: UploadFile = File(...),
    x_kiosk_key: str | None = Header(default=None, alias="X-Kiosk-Key"),
    db: Database = Depends(get_db),
    settings: Settings = Depends(get_settings),
    engine: FaceEngine = Depends(get_face_engine),
) -> dict[str, Any]:
    """Public scanner endpoint. Accepts one photo and toggles check-in/check-out."""
    if settings.kiosk_key is not None:
        if x_kiosk_key is None or not hmac.compare_digest(x_kiosk_key, settings.kiosk_key):
            raise api_error(
                401,
                "invalid_kiosk_key",
                "This scanner is not paired with the server. Check the kiosk key in scanner settings.",
            )

    data = await image.read(settings.max_upload_bytes + 1)
    if len(data) > settings.max_upload_bytes:
        raise api_error(
            413,
            "file_too_large",
            f"That photo is larger than {settings.max_upload_mb} MB. Try again.",
        )
    if not data:
        raise api_error(422, "invalid_image", "No photo was received. Try scanning again.")

    try:
        face = await run_in_threadpool(engine.analyze, data)
    except FaceEngineError as exc:
        if exc.code == "recognition_unavailable":
            raise api_error(503, exc.code, exc.message) from exc
        return {
            "result": exc.code,
            "message": ERROR_COPY.get(exc.code, exc.message),
        }

    with db.connection() as conn:
        student_row, similarity = recognize_student(conn, face.embedding, settings)

    if student_row is None or similarity is None:
        return {
            "result": "unrecognized",
            "message": "Face not recognised. Visit the admin office to register your face.",
        }

    outcome = toggle_attendance(db, settings, student_row, similarity)
    return scan_success_payload(outcome, similarity, settings)
