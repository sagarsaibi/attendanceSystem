import type { ReactNode } from "react";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";

import { BrandMark } from "./Brand";

export function BootScreen({ label = "Checking your session" }: { label?: string }) {
  return (
    <div className="boot-screen" role="status" aria-live="polite">
      <div className="boot-screen__card sheet">
        <BrandMark size={34} />
        <Loader2 className="spin" size={18} aria-hidden="true" />
        <p>{label}…</p>
      </div>
    </div>
  );
}

export function ErrorPanel({
  title = "This section could not load",
  message,
  onRetry,
  retryLabel = "Try again",
}: {
  title?: string;
  message: string;
  onRetry: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="state-panel state-panel--error" role="alert">
      <span className="state-panel__icon" aria-hidden="true">
        <AlertTriangle size={22} strokeWidth={1.7} />
      </span>
      <h2>{title}</h2>
      <p>{message}</p>
      <button type="button" className="btn btn--card" onClick={onRetry}>
        <RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />
        {retryLabel}
      </button>
    </div>
  );
}

export function SkeletonLine({ width = "100%" }: { width?: string }) {
  return <span className="skeleton skeleton--line" style={{ width }} aria-hidden="true" />;
}

export function InlineNote({ children, tone = "info" }: { children: ReactNode; tone?: "info" | "error" | "success" }) {
  return (
    <div className={`inline-note inline-note--${tone}`} role={tone === "error" ? "alert" : undefined}>
      {children}
    </div>
  );
}
