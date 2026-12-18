#!/usr/bin/env python3
"""Download the two OpenCV Zoo ONNX models used for face detection and recognition."""

from __future__ import annotations

import sys
import urllib.request
from pathlib import Path

MODELS_DIR = Path(__file__).resolve().parents[1] / "models"

MODELS = {
    "face_detection_yunet_2023mar.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_detection_yunet/face_detection_yunet_2023mar.onnx"
    ),
    "face_recognition_sface_2021dec.onnx": (
        "https://github.com/opencv/opencv_zoo/raw/main/models/"
        "face_recognition_sface/face_recognition_sface_2021dec.onnx"
    ),
}


def main() -> int:
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    for filename, url in MODELS.items():
        target = MODELS_DIR / filename
        if target.is_file() and target.stat().st_size > 100_000:
            print(f"already present: {filename} ({target.stat().st_size // 1024} KB)")
            continue
        print(f"downloading: {filename}")
        tmp = target.with_suffix(".onnx.part")
        try:
            urllib.request.urlretrieve(url, tmp)
            tmp.replace(target)
        except Exception as exc:  # noqa: BLE001 - show a clear message to the operator
            tmp.unlink(missing_ok=True)
            print(f"failed to download {filename}: {exc}", file=sys.stderr)
            return 1
        print(f"saved: {filename} ({target.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
