from __future__ import annotations

import io
from pathlib import Path

import pytest
from PIL import Image

from app.face import FaceEngine, FaceEngineError, cosine_similarity

SERVER_ROOT = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures"


@pytest.fixture(scope="module")
def engine() -> FaceEngine:
    return FaceEngine(SERVER_ROOT / "models")


def test_same_person_scores_above_threshold(engine: FaceEngine):
    first = engine.analyze((FIXTURES / "obama.jpg").read_bytes())
    second = engine.analyze((FIXTURES / "obama2.jpg").read_bytes())
    score = cosine_similarity(
        __import__("numpy").asarray(first.embedding), __import__("numpy").asarray(second.embedding)
    )
    assert len(first.embedding) == 128
    assert score > 0.40
    assert abs(sum(x * x for x in first.embedding) - 1.0) < 1e-3


def test_different_people_score_below_threshold(engine: FaceEngine):
    import numpy as np

    obama = engine.analyze((FIXTURES / "obama.jpg").read_bytes())
    biden = engine.analyze((FIXTURES / "biden.jpg").read_bytes())
    score = cosine_similarity(np.asarray(obama.embedding), np.asarray(biden.embedding))
    assert score < 0.40


def test_blank_image_has_no_face(engine: FaceEngine):
    buffer = io.BytesIO()
    Image.new("RGB", (640, 480), (230, 225, 215)).save(buffer, format="JPEG")
    with pytest.raises(FaceEngineError) as error:
        engine.analyze(buffer.getvalue())
    assert error.value.code == "no_face"


def test_garbage_bytes_are_invalid(engine: FaceEngine):
    with pytest.raises(FaceEngineError) as error:
        engine.analyze(b"not an image at all")
    assert error.value.code == "invalid_image"


def test_group_photo_is_rejected(engine: FaceEngine):
    left = Image.open(FIXTURES / "obama.jpg").convert("RGB")
    right = Image.open(FIXTURES / "biden.jpg").convert("RGB")
    height = 520
    left = left.resize((round(left.width * height / left.height), height))
    right = right.resize((round(right.width * height / right.height), height))
    canvas = Image.new("RGB", (left.width + right.width, height), (240, 238, 232))
    canvas.paste(left, (0, 0))
    canvas.paste(right, (left.width, 0))
    buffer = io.BytesIO()
    canvas.save(buffer, format="JPEG", quality=92)
    with pytest.raises(FaceEngineError) as error:
        engine.analyze(buffer.getvalue())
    assert error.value.code == "multiple_faces"


def test_missing_models_report_unavailable(tmp_path):
    engine = FaceEngine(tmp_path / "no-models")
    assert engine.models_available is False
    with pytest.raises(FaceEngineError) as error:
        engine.analyze((FIXTURES / "obama.jpg").read_bytes())
    assert error.value.code == "recognition_unavailable"
