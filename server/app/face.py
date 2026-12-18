from __future__ import annotations

import io
import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps

DETECTOR_FILE = "face_detection_yunet_2023mar.onnx"
RECOGNIZER_FILE = "face_recognition_sface_2021dec.onnx"

MAX_IMAGE_SIDE = 1600
MIN_IMAGE_SIDE = 480
MIN_FACE_PIXELS = 64
DETECTION_SCORE = 0.75

ERROR_COPY: dict[str, str] = {
    "no_face": "No face found in the photo. Look straight at the camera in good light and try again.",
    "multiple_faces": "More than one face is in the frame. Only one person should be in the photo.",
    "face_too_small": "The face is too small. Move closer to the camera and try again.",
    "invalid_image": "That file could not be read as an image. Use a JPG, PNG or WebP photo.",
    "recognition_unavailable": (
        "Face recognition models are not loaded on the server. "
        "Run scripts/download_models.py in the server folder and restart the server."
    ),
}


class FaceEngineError(Exception):
    def __init__(self, code: str, message: str | None = None):
        self.code = code
        self.message = message or ERROR_COPY.get(code, "The face could not be checked.")
        super().__init__(self.message)


@dataclass(frozen=True)
class FaceResult:
    embedding: list[float]
    face_score: float


class FaceEngine:
    """YuNet detection plus SFace embedding, loaded lazily and guarded by a lock."""

    def __init__(self, models_dir: Path):
        self.models_dir = models_dir
        self._detector: cv2.FaceDetectorYN | None = None
        self._recognizer: cv2.FaceRecognizerSF | None = None
        self._lock = threading.Lock()

    @property
    def models_available(self) -> bool:
        return (self.models_dir / DETECTOR_FILE).is_file() and (
            self.models_dir / RECOGNIZER_FILE
        ).is_file()

    def _ensure_loaded(self) -> tuple[cv2.FaceDetectorYN, cv2.FaceRecognizerSF]:
        if self._detector is not None and self._recognizer is not None:
            return self._detector, self._recognizer
        if not self.models_available:
            raise FaceEngineError("recognition_unavailable")
        try:
            detector = cv2.FaceDetectorYN.create(
                str(self.models_dir / DETECTOR_FILE),
                "",
                (320, 320),
                DETECTION_SCORE,
                0.3,
                5000,
            )
            recognizer = cv2.FaceRecognizerSF.create(
                str(self.models_dir / RECOGNIZER_FILE), ""
            )
        except cv2.error as exc:
            raise FaceEngineError("recognition_unavailable") from exc
        self._detector, self._recognizer = detector, recognizer
        return detector, recognizer

    @staticmethod
    def _decode(image_bytes: bytes) -> np.ndarray:
        if not image_bytes:
            raise FaceEngineError("invalid_image")
        try:
            with Image.open(io.BytesIO(image_bytes)) as raw:
                image = ImageOps.exif_transpose(raw).convert("RGB")
        except Exception as exc:  # Pillow raises several unrelated types
            raise FaceEngineError("invalid_image") from exc

        width, height = image.size
        if width < 24 or height < 24:
            raise FaceEngineError("invalid_image")

        longest = max(width, height)
        if longest > MAX_IMAGE_SIDE:
            scale = MAX_IMAGE_SIDE / longest
            image = image.resize(
                (max(1, round(width * scale)), max(1, round(height * scale))),
                Image.Resampling.LANCZOS,
            )
        elif longest < MIN_IMAGE_SIDE:
            scale = MIN_IMAGE_SIDE / longest
            image = image.resize(
                (round(width * scale), round(height * scale)),
                Image.Resampling.LANCZOS,
            )

        rgb = np.asarray(image, dtype=np.uint8)
        return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    def analyze(self, image_bytes: bytes) -> FaceResult:
        """Return one normalized face embedding, or raise FaceEngineError."""
        bgr = self._decode(image_bytes)
        height, width = bgr.shape[:2]

        with self._lock:
            detector, recognizer = self._ensure_loaded()
            try:
                detector.setInputSize((width, height))
                _, faces = detector.detect(bgr)
            except cv2.error as exc:
                raise FaceEngineError("invalid_image") from exc

            if faces is None or len(faces) == 0:
                raise FaceEngineError("no_face")

            valid = [row for row in faces if float(row[-1]) >= DETECTION_SCORE * 0.9]
            if not valid:
                raise FaceEngineError("no_face")
            if len(valid) > 1:
                # Keep whichever face is most prominent; if it still leaves another
                # confident face in frame, the scan is ambiguous.
                valid.sort(key=lambda row: float(row[2]) * float(row[3]), reverse=True)
                if float(valid[1][2]) >= MIN_FACE_PIXELS:
                    raise FaceEngineError("multiple_faces")

            face = max(valid, key=lambda row: float(row[-1]))
            if float(face[2]) < MIN_FACE_PIXELS or float(face[3]) < MIN_FACE_PIXELS:
                raise FaceEngineError("face_too_small")

            try:
                aligned = recognizer.alignCrop(bgr, face)
                raw_feature = recognizer.feature(aligned)
            except cv2.error as exc:
                raise FaceEngineError("no_face") from exc

        vector = np.asarray(raw_feature, dtype=np.float32).reshape(-1)
        norm = float(np.linalg.norm(vector))
        if vector.size == 0 or not np.isfinite(vector).all() or norm == 0.0:
            raise FaceEngineError("no_face")
        vector = vector / norm
        return FaceResult(embedding=[float(x) for x in vector], face_score=float(face[-1]))


def cosine_similarity(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom == 0.0:
        return 0.0
    return float(np.dot(a, b) / denom)
