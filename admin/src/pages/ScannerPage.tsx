import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Camera,
  CameraOff,
  CheckCircle2,
  LayoutGrid,
  Loader2,
  RefreshCw,
  ScanFace,
  Settings,
  SwitchCamera,
  XCircle,
} from "lucide-react";

import { BrandMark } from "../components/Brand";
import { ScannerResultCard } from "../components/ScannerResultCard";
import { ScannerSettingsDialog } from "../components/ScannerSettingsDialog";
import {
  SCANNER_HISTORY_LIMIT,
  checkHealth,
  loadKioskKey,
  loadScanHistory,
  saveKioskKey,
  saveScanHistory,
  scanFace,
  type HealthResult,
  type ScanResultView,
  type ScanTone,
  type ScannerHistoryEntry,
} from "../lib/scan";

type Facing = "front" | "back";
type CameraState = "idle" | "starting" | "live" | "denied" | "missing" | "busy" | "insecure" | "error";
type HealthState = { state: "checking" } | { state: "done"; result: HealthResult };
type StatusTone = "checking" | "online" | "warning" | "offline";

const HEALTH_POLL_MS = 30000;
const FRAME_MAX_SIDE = 960;

function formatClock(at: number): string {
  try {
    return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

function vibrate(tone: ScanTone): void {
  try {
    if (typeof navigator.vibrate === "function") {
      navigator.vibrate(tone === "success" ? 40 : tone === "warning" ? [60, 50, 60] : [30, 40, 30]);
    }
  } catch {
    // Haptics are optional; the result card carries the outcome.
  }
}

/** Shrinks the current video frame to a JPEG no larger than FRAME_MAX_SIDE on its long side. */
function captureFrame(video: HTMLVideoElement): Promise<Blob | null> {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return Promise.resolve(null);
  const scale = Math.min(1, FRAME_MAX_SIDE / Math.max(vw, vh));
  const outW = Math.max(1, Math.round(vw * scale));
  const outH = Math.max(1, Math.round(vh * scale));
  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.drawImage(video, 0, 0, outW, outH);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.86);
  });
}

function cameraPanelCopy(state: Exclude<CameraState, "live">): {
  title: string;
  copy: string;
  action: string | null;
} {
  switch (state) {
    case "starting":
      return {
        title: "Starting the camera…",
        copy: "Allow camera access if your browser asks for it.",
        action: null,
      };
    case "denied":
      return {
        title: "Camera access is blocked",
        copy: "Allow camera permission for this site from your browser's address bar or site settings, then try again.",
        action: "Try again",
      };
    case "missing":
      return {
        title: "No camera was found",
        copy: "Connect a camera or open this page on a device with one, then try again.",
        action: "Try again",
      };
    case "busy":
      return {
        title: "The camera is in use",
        copy: "Close other apps or tabs that are using the camera, then try again.",
        action: "Try again",
      };
    case "insecure":
      return {
        title: "A secure connection is needed",
        copy: "Browsers only share the camera over HTTPS or on localhost. Open this scanner at an https:// address, or use the Rollcall mobile app instead.",
        action: "Try again",
      };
    case "error":
      return {
        title: "The camera could not start",
        copy: "Something interrupted the camera. Close other apps using it, then try again.",
        action: "Try again",
      };
    case "idle":
    default:
      return {
        title: "Ready when you are",
        copy: "Start the camera to check students in and out. The preview stays on this device and only the captured frame is sent for matching.",
        action: "Start camera",
      };
  }
}

function historyIcon(tone: ScanTone) {
  if (tone === "success") return <CheckCircle2 size={17} strokeWidth={2} aria-hidden="true" />;
  if (tone === "warning") return <AlertCircle size={17} strokeWidth={2} aria-hidden="true" />;
  return <XCircle size={17} strokeWidth={2} aria-hidden="true" />;
}

/**
 * Public browser scanner at /admin/user (also reachable at /user). It mirrors the
 * Rollcall mobile scanner inside the admin app: same viewfinder, result cards,
 * recent list and optional kiosk-key pairing, using the browser camera instead
 * of the phone's.
 */
export function ScannerPage() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startIdRef = useRef(0);
  const scanningRef = useRef(false);

  const [cameraState, setCameraState] = useState<CameraState>("idle");
  const [cameraReady, setCameraReady] = useState(false);
  const [facing, setFacing] = useState<Facing>("front");
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<ScanResultView | null>(null);
  const [history, setHistory] = useState<ScannerHistoryEntry[]>(() => loadScanHistory());
  const [kioskKey, setKioskKey] = useState<string>(() => loadKioskKey());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [health, setHealth] = useState<HealthState>({ state: "checking" });

  useEffect(() => {
    const previous = document.title;
    document.title = "Rollcall Scanner";
    return () => {
      document.title = previous;
    };
  }, []);

  // Report server state in the header and refresh it while the page is visible.
  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void checkHealth().then((outcome) => {
        if (alive) setHealth({ state: "done", result: outcome });
      });
    };
    refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") refresh();
    }, HEALTH_POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const stopTracks = useCallback(() => {
    startIdRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  useEffect(() => stopTracks, [stopTracks]);

  // Attach the stream once the live preview is in the DOM.
  useEffect(() => {
    const video = videoRef.current;
    if (cameraState !== "live" || !video || !streamRef.current) return;
    if (video.srcObject !== streamRef.current) video.srcObject = streamRef.current;
    void video.play().catch(() => {
      // Autoplay can be briefly rejected while the element becomes visible; the frame still renders.
    });
  }, [cameraState]);

  const startCamera = useCallback(async (nextFacing: Facing) => {
    const video = videoRef.current;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (video) video.srcObject = null;
    setCameraReady(false);

    const startId = ++startIdRef.current;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState("insecure");
      return;
    }

    setCameraState("starting");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: nextFacing === "front" ? "user" : "environment",
          width: { ideal: 1280 },
          height: { ideal: 960 },
        },
        audio: false,
      });
      if (startIdRef.current !== startId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      setCameraState("live");
    } catch (caught) {
      if (startIdRef.current !== startId) return;
      const name = caught instanceof DOMException ? caught.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") setCameraState("denied");
      else if (name === "NotFoundError" || name === "OverconstrainedError") setCameraState("missing");
      else if (name === "NotReadableError" || name === "AbortError") setCameraState("busy");
      else setCameraState("error");
    }
  }, []);

  const flipCamera = useCallback(() => {
    if (scanningRef.current) return;
    const next: Facing = facing === "front" ? "back" : "front";
    setFacing(next);
    void startCamera(next);
  }, [facing, startCamera]);

  const handleScan = useCallback(async () => {
    if (scanningRef.current) return;
    const video = videoRef.current;
    if (cameraState !== "live" || !video) return;

    scanningRef.current = true;
    setScanning(true);
    try {
      const blob = cameraReady && video.videoWidth > 0 ? await captureFrame(video) : null;
      let outcome: ScanResultView;
      if (!blob) {
        outcome = {
          tone: "error",
          code: "camera",
          eyebrow: "Camera problem",
          title: "The camera did not take a photo",
          message: "Hold steady and tap Scan face again. If the camera is still starting, wait a moment.",
          meta: [],
        };
      } else {
        outcome = await scanFace(blob, kioskKey);
      }

      const at = Date.now();
      setResult(outcome);
      vibrate(outcome.tone);
      const entry: ScannerHistoryEntry = {
        id: `${at}-${Math.random().toString(36).slice(2, 8)}`,
        at,
        tone: outcome.tone,
        heading: outcome.title,
        note: outcome.tone === "success" ? outcome.eyebrow : outcome.message,
      };
      setHistory((previous) => {
        const next = [entry, ...previous].slice(0, SCANNER_HISTORY_LIMIT);
        saveScanHistory(next);
        return next;
      });
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }, [cameraReady, cameraState, kioskKey]);

  const handleSaveKioskKey = useCallback(
    (next: string) => {
      setKioskKey(next);
      saveKioskKey(next);
      setSettingsOpen(false);
      // A pairing error belongs to the previous key; clear it once a new key is saved.
      setResult((current) => (current?.code === "invalid_kiosk_key" ? null : current));
    },
    []
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    saveScanHistory([]);
  }, []);

  const statusPill = useMemo((): { tone: StatusTone; label: string } => {
    if (health.state === "checking") return { tone: "checking", label: "Checking" };
    const current = health.result;
    if (!current.ok) return { tone: "offline", label: "Offline" };
    if (!current.modelsReady) return { tone: "warning", label: "Setup needed" };
    return { tone: "online", label: "Online" };
  }, [health]);

  const live = cameraState === "live";
  const canScan = live && cameraReady && !scanning;
  const panel = live ? null : cameraPanelCopy(cameraState);
  let panelIcon: ReactNode = null;
  if (!live) {
    if (cameraState === "starting") {
      panelIcon = <Loader2 className="spin" size={26} strokeWidth={2} aria-hidden="true" />;
    } else if (cameraState === "idle") {
      panelIcon = <ScanFace size={26} strokeWidth={1.7} aria-hidden="true" />;
    } else {
      panelIcon = <CameraOff size={26} strokeWidth={1.7} aria-hidden="true" />;
    }
  }

  return (
    <div className="scanner-page">
      <header className="scanner-topbar">
        <div className="scanner-topbar__inner">
          <div className="scanner-brand">
            <BrandMark size={34} />
            <div className="scanner-brand__text">
              <span className="scanner-brand__name">Rollcall</span>
              <span className="scanner-brand__tag">Attendance scanner</span>
            </div>
          </div>
          <div className="scanner-topbar__actions">
            <Link to="/" className="btn btn--quiet btn--compact scanner-desk-link" aria-label="Open the admin desk">
              <LayoutGrid size={16} strokeWidth={1.8} aria-hidden="true" />
              <span>Admin desk</span>
            </Link>
            <button
              type="button"
              className={`scanner-status scanner-status--${statusPill.tone}`}
              onClick={() => setSettingsOpen(true)}
              aria-label={`Server status: ${statusPill.label}. Open scanner settings`}
            >
              {statusPill.label}
            </button>
            <button
              type="button"
              className="scanner-icon-btn"
              onClick={() => setSettingsOpen(true)}
              aria-label="Scanner settings"
            >
              <Settings size={18} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="scanner-main">
        <h1 className="visually-hidden">Rollcall attendance scanner</h1>
        <div className="scanner-layout">
          <section className="scanner-stage" aria-label="Face scanner camera">
            <div className={`scanner-camera${live ? " scanner-camera--live" : ""}`}>
              <video
                ref={videoRef}
                className={`scanner-camera__video${facing === "front" ? " scanner-camera__video--mirror" : ""}`}
                hidden={!live}
                muted
                playsInline
                autoPlay
                onLoadedData={() => setCameraReady(true)}
                onPlaying={() => setCameraReady(true)}
                aria-label="Live camera preview"
              />

              {live ? (
                <>
                  <div className="scanner-guide" aria-hidden="true">
                    <div className="scanner-guide__frame">
                      <span className="scanner-guide__corner scanner-guide__corner--tl" />
                      <span className="scanner-guide__corner scanner-guide__corner--tr" />
                      <span className="scanner-guide__corner scanner-guide__corner--bl" />
                      <span className="scanner-guide__corner scanner-guide__corner--br" />
                    </div>
                    <span className="scanner-guide__oval" />
                  </div>

                  <div className="scanner-camera__top">
                    <span className="scanner-camera__chip">
                      <ScanFace size={14} strokeWidth={2} aria-hidden="true" />
                      {scanning ? "Checking face" : cameraReady ? "Camera ready" : "Starting camera"}
                    </span>
                    <button
                      type="button"
                      className="scanner-camera__flip"
                      onClick={flipCamera}
                      disabled={scanning}
                      aria-label={`Switch to the ${facing === "front" ? "rear" : "front"} camera`}
                    >
                      <SwitchCamera size={19} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  </div>

                  {!cameraReady ? (
                    <div className="scanner-camera__veil" role="status">
                      <Loader2 className="spin" size={22} strokeWidth={2} aria-hidden="true" />
                      <p>Starting the camera…</p>
                    </div>
                  ) : null}

                  {scanning ? (
                    <div className="scanner-camera__veil scanner-camera__veil--scanning" role="status" aria-live="polite">
                      <Loader2 className="spin" size={28} strokeWidth={2} aria-hidden="true" />
                      <p>Checking face…</p>
                    </div>
                  ) : null}
                </>
              ) : (
                <div
                  className="scanner-camera__panel"
                  role={cameraState === "starting" ? "status" : undefined}
                  aria-live={cameraState === "starting" ? "polite" : undefined}
                >
                  <span className="scanner-camera__badge" aria-hidden="true">
                    {panelIcon}
                  </span>
                  <p className="scanner-camera__title">{panel?.title}</p>
                  <p className="scanner-camera__copy">{panel?.copy}</p>
                  {panel?.action ? (
                    <button type="button" className="scanner-camera__cta" onClick={() => void startCamera(facing)}>
                      {cameraState === "idle" ? (
                        <Camera size={18} strokeWidth={1.9} aria-hidden="true" />
                      ) : (
                        <RefreshCw size={17} strokeWidth={1.9} aria-hidden="true" />
                      )}
                      {panel.action}
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          </section>

          <section className="scanner-panel" aria-label="Scan controls and result">
            {result ? (
              <ScannerResultCard
                result={result}
                onDismiss={() => setResult(null)}
                onOpenSettings={() => setSettingsOpen(true)}
              />
            ) : (
              <div className="scanner-intro">
                <h2 className="scanner-intro__title">Scan a face to mark attendance</h2>
                <p className="scanner-intro__copy">
                  The first scan checks a student in; the next scan checks them out. Only active,
                  registered students are matched.
                </p>
              </div>
            )}

            <button
              type="button"
              className="scanner-scan-btn"
              onClick={() => void handleScan()}
              disabled={!canScan}
              aria-label={scanning ? "Checking face" : result ? "Scan next face" : "Scan face"}
              aria-busy={scanning}
            >
              {scanning ? (
                <Loader2 className="spin" size={21} strokeWidth={2} aria-hidden="true" />
              ) : (
                <Camera size={21} strokeWidth={1.9} aria-hidden="true" />
              )}
              {scanning ? "Checking face…" : result ? "Scan next face" : "Scan face"}
            </button>

            {history.length > 0 ? (
              <section className="scanner-history" aria-label="Recent scans on this device">
                <div className="scanner-history__head">
                  <h3 className="scanner-history__title">Recent on this device</h3>
                  <button type="button" className="btn btn--quiet btn--compact" onClick={clearHistory}>
                    Clear
                  </button>
                </div>
                <ul className="scanner-history__list">
                  {history.map((entry) => (
                    <li key={entry.id} className="scanner-history__row">
                      <span className={`scanner-history__icon scanner-history__icon--${entry.tone}`} aria-hidden="true">
                        {historyIcon(entry.tone)}
                      </span>
                      <span className="scanner-history__text">
                        <span className="scanner-history__heading">{entry.heading}</span>
                        <span className="scanner-history__note">{entry.note}</span>
                      </span>
                      <span className="scanner-history__time mono">{formatClock(entry.at)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            <p className="scanner-footnote">
              Faces are matched on this Rollcall server. This browser keeps only the kiosk key, if
              set, and the recent list above.
            </p>
          </section>
        </div>
      </main>

      <footer className="app-footer scanner-footer">
        <p>Rollcall attendance scanner</p>
        <p className="scanner-footer__link">
          <Link to="/">Open the admin desk</Link>
        </p>
      </footer>

      <ScannerSettingsDialog
        open={settingsOpen}
        kioskKey={kioskKey}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveKioskKey}
      />
    </div>
  );
}
