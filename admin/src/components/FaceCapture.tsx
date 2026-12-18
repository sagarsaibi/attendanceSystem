import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { Camera, CheckCircle2, RotateCcw, Upload } from "lucide-react";

type CameraState = "off" | "starting" | "live";

interface FaceCaptureProps {
  photo: Blob | null;
  sourceName: string | null;
  onChange: (photo: Blob | null, sourceName: string | null) => void;
  hint?: string;
  error?: string;
  inputId?: string;
}

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "image/webp"];

export function FaceCapture({
  photo,
  sourceName,
  onChange,
  hint,
  error,
  inputId = "face-photo-file",
}: FaceCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [cameraState, setCameraState] = useState<CameraState>("off");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!photo) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraState("off");
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  useEffect(() => {
    const video = videoRef.current;
    if (cameraState !== "live" || !video || !streamRef.current || photo) return;
    if (video.srcObject !== streamRef.current) video.srcObject = streamRef.current;
    video.play().catch(() => {
      // Autoplay can be briefly rejected while the element becomes visible; the frame still renders.
    });
  }, [cameraState, photo]);

  const startCamera = async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "This browser cannot open the camera on this address. Use HTTPS or localhost, or upload a photo instead."
      );
      return;
    }
    setCameraState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraState("live");
    } catch (caught) {
      stopCamera();
      const name = caught instanceof DOMException ? caught.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setCameraError("Camera access is blocked. Allow camera permission for this site, or upload a photo instead.");
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        setCameraError("No camera was found on this device. Upload a photo instead.");
      } else {
        setCameraError("The camera could not be started. Close other apps using it, or upload a photo instead.");
      }
    }
  };

  const capture = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) {
      setCameraError("The camera is still warming up. Try again in a moment.");
      return;
    }
    setCameraError(null);
    // Crop the centre 4:3 region to match the preview frame.
    const targetAspect = 4 / 3;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    let sw = vw;
    let sh = vh;
    if (vw / vh > targetAspect) sw = vh * targetAspect;
    else sh = vw / targetAspect;

    const canvas = document.createElement("canvas");
    const outW = Math.min(960, Math.round(sw));
    const outH = Math.round(outW / targetAspect);
    canvas.width = outW;
    canvas.height = outH;
    const context = canvas.getContext("2d");
    if (!context) {
      setCameraError("This browser could not prepare the photo. Try uploading one instead.");
      return;
    }
    context.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, outW, outH);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError("The photo could not be captured. Try again.");
          return;
        }
        stopCamera();
        onChange(blob, "Camera capture");
      },
      "image/jpeg",
      0.9
    );
  };

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!ACCEPTED.includes(file.type)) {
      stopCamera();
      setCameraError("Choose a JPG, PNG or WebP photo.");
      return;
    }
    if (file.size > MAX_BYTES) {
      stopCamera();
      setCameraError("That photo is larger than 8 MB. Choose a smaller one.");
      return;
    }
    stopCamera();
    setCameraError(null);
    onChange(file, file.name);
  };

  const retake = () => {
    stopCamera();
    setCameraError(null);
    onChange(null, null);
  };

  const openPicker = () => {
    fileInputRef.current?.click();
  };

  const shownError = error || cameraError;
  const live = cameraState === "live" && !photo;

  return (
    <div className="face-capture">
      {hint ? <p className="face-capture__hint">{hint}</p> : null}

      <div className={`face-frame${live ? " face-frame--live" : ""}`}>
        <video
          ref={videoRef}
          className="face-frame__video"
          hidden={!live}
          muted
          playsInline
          aria-label="Live camera preview"
        />
        {photo && previewUrl ? (
          <img className="face-frame__img" src={previewUrl} alt="Selected face photo preview" />
        ) : null}
        {live ? (
          <div className="face-guide" aria-hidden="true">
            <span>Centre your face</span>
          </div>
        ) : null}
        {!photo && !live ? (
          <div className="face-frame__idle">
            <Camera size={26} strokeWidth={1.6} aria-hidden="true" />
            <p>{cameraState === "starting" ? "Opening the camera…" : "The camera is off"}</p>
            <span>Start the camera to take a photo, or upload one below.</span>
          </div>
        ) : null}
      </div>

      {photo ? (
        <p className="face-capture__ready" role="status">
          <CheckCircle2 size={16} strokeWidth={1.9} aria-hidden="true" />
          Photo ready{sourceName ? `: ${sourceName}` : ""}
        </p>
      ) : null}

      {shownError ? (
        <p className="field-error" role="alert">
          {shownError}
        </p>
      ) : null}

      <div className="face-capture__actions">
        {photo ? (
          <>
            <button type="button" className="btn btn--card" onClick={retake}>
              <RotateCcw size={16} strokeWidth={1.8} aria-hidden="true" />
              Retake photo
            </button>
            <button type="button" className="btn btn--quiet" onClick={openPicker}>
              <Upload size={16} strokeWidth={1.8} aria-hidden="true" />
              Upload a different photo
            </button>
          </>
        ) : live ? (
          <>
            <button type="button" className="btn btn--ink" onClick={capture}>
              <Camera size={16} strokeWidth={1.8} aria-hidden="true" />
              Capture photo
            </button>
            <button type="button" className="btn btn--card" onClick={stopCamera}>
              Stop camera
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn btn--ink"
              onClick={startCamera}
              disabled={cameraState === "starting"}
            >
              <Camera size={16} strokeWidth={1.8} aria-hidden="true" />
              {cameraState === "starting" ? "Opening camera…" : "Start camera"}
            </button>
            <button type="button" className="btn btn--card" onClick={openPicker}>
              <Upload size={16} strokeWidth={1.8} aria-hidden="true" />
              Upload photo
            </button>
          </>
        )}
      </div>

      <label htmlFor={inputId} className="visually-hidden">
        Upload a face photo
      </label>
      <input
        ref={fileInputRef}
        id={inputId}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="visually-hidden"
        onChange={onFileChange}
      />
    </div>
  );
}
