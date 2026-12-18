import type { LucideIcon } from "lucide-react";
import {
  AlertCircle,
  CameraOff,
  CheckCircle2,
  CloudOff,
  HelpCircle,
  ImageOff,
  KeyRound,
  LogIn,
  LogOut,
  ScanFace,
  ScanLine,
  ServerOff,
  Settings,
  TimerOff,
  Users,
  WifiOff,
  X,
} from "lucide-react";

import type { ScanResultView } from "../lib/scan";

const ICONS: Record<string, LucideIcon> = {
  check_in: LogIn,
  check_out: LogOut,
  duplicate_check_in: CheckCircle2,
  duplicate_check_out: CheckCircle2,
  unrecognized: HelpCircle,
  no_face: ScanFace,
  multiple_faces: Users,
  face_too_small: ScanLine,
  invalid_image: ImageOff,
  invalid_kiosk_key: KeyRound,
  recognition_unavailable: ServerOff,
  file_too_large: CloudOff,
  network: WifiOff,
  timeout: TimerOff,
  camera: CameraOff,
  server_error: AlertCircle,
  bad_reply: AlertCircle,
};

interface ScannerResultCardProps {
  result: ScanResultView;
  onDismiss: () => void;
  onOpenSettings: () => void;
}

/** The answer to one scan: who it was and what changed, or what went wrong. */
export function ScannerResultCard({ result, onDismiss, onOpenSettings }: ScannerResultCardProps) {
  const Icon = ICONS[result.code] ?? AlertCircle;

  return (
    <section
      className={`scanner-result scanner-result--${result.tone}`}
      role="status"
      aria-live="polite"
      aria-label={`${result.eyebrow}. ${result.title}. ${result.message}`}
    >
      <div className="scanner-result__head">
        <span className="scanner-result__badge" aria-hidden="true">
          <Icon size={22} strokeWidth={1.9} />
        </span>
        <div className="scanner-result__heading">
          <p className="scanner-result__eyebrow">{result.eyebrow}</p>
          <h2 className="scanner-result__title">{result.title}</h2>
        </div>
        <button
          type="button"
          className="scanner-icon-btn scanner-icon-btn--quiet"
          onClick={onDismiss}
          aria-label="Dismiss result"
        >
          <X size={18} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>

      <p className="scanner-result__message">{result.message}</p>

      {result.meta.length > 0 ? (
        <div className="scanner-result__meta">
          {result.meta.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}

      {result.code === "invalid_kiosk_key" ? (
        <button type="button" className="btn btn--card btn--compact scanner-result__action" onClick={onOpenSettings}>
          <Settings size={15} strokeWidth={1.8} aria-hidden="true" />
          Open scanner settings
        </button>
      ) : null}
    </section>
  );
}
