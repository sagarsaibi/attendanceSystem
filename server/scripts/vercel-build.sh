#!/usr/bin/env bash
# Vercel build step for Rollcall (wired up by vercel.json). It builds the admin
# desk (admin desk + browser scanner) into admin/dist and makes sure the two
# face-recognition ONNX models exist in server/models, so both are picked up in
# the FastAPI function bundle. Models are git-ignored locally, hence the
# download fallback for Git-based Vercel builds.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "==> Building the admin desk"
npm --prefix admin ci --no-audit --no-fund
npm --prefix admin run build

echo "==> Ensuring face recognition models are present"
mkdir -p server/models

fetch_model() {
  local file="$1"
  local url="$2"
  local target="server/models/${file}"
  if [ -f "$target" ] && [ "$(wc -c < "$target" | tr -d ' ')" -gt 100000 ]; then
    echo "already present: ${file}"
    return 0
  fi
  echo "downloading: ${file}"
  curl -fsSL --retry 3 --retry-delay 2 -o "${target}.part" "$url"
  mv "${target}.part" "$target"
  echo "saved: ${file}"
}

fetch_model face_detection_yunet_2023mar.onnx \
  "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"
fetch_model face_recognition_sface_2021dec.onnx \
  "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"

echo "==> Vercel build assets ready (admin/dist + server/models)"
