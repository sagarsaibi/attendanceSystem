/**
 * Browser scanner client for the public /admin/user page. It talks to the same
 * server that served this page (no admin token needed) and maps every outcome
 * — recognised face, rejected frame, pairing or network problem — to a value
 * the scanner UI can draw.
 */

export type ScanTone = "success" | "warning" | "error";

export interface ScanResultView {
  tone: ScanTone;
  /** Stable machine code: check_in, duplicate_check_in, unrecognized, network, invalid_kiosk_key, ... */
  code: string;
  eyebrow: string;
  title: string;
  message: string;
  meta: string[];
}

export interface HealthResult {
  ok: boolean;
  modelsReady: boolean;
  timezone: string | null;
  message: string;
}

export interface ScannerHistoryEntry {
  id: string;
  /** Epoch milliseconds for the moment the result arrived in this browser. */
  at: number;
  tone: ScanTone;
  heading: string;
  note: string;
}

interface ScanSuccessPayload {
  result: "success";
  duplicate: boolean;
  action: "check_in" | "check_out";
  message: string;
  student: {
    id: number;
    student_id: string;
    full_name: string;
    department: string | null;
    year: string | null;
  };
  attendance: {
    session_id: number;
    date: string;
    check_in_at: string;
    check_out_at: string | null;
    check_in_time: string;
    check_out_time: string | null;
    duration_seconds: number | null;
    duration_label: string | null;
    status: "open" | "closed";
  };
  similarity: number;
}

const KIOSK_KEY_STORAGE = "rollcall.scanner.kioskKey";
const HISTORY_STORAGE = "rollcall.scanner.webHistory.v1";

export const SCANNER_HISTORY_LIMIT = 6;

const SCAN_TIMEOUT_MS = 20000;
const HEALTH_TIMEOUT_MS = 6000;

function joinMeta(parts: Array<string | null | undefined>, separator = " · "): string {
  return parts
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(separator);
}

function errorView(
  code: string,
  eyebrow: string,
  title: string,
  message: string,
  meta: string[] = []
): ScanResultView {
  return { tone: "error", code, eyebrow, title, message, meta };
}

function noticeView(code: string, eyebrow: string, title: string, message: string): ScanResultView {
  return { tone: "warning", code, eyebrow, title, message, meta: [] };
}

function successView(payload: ScanSuccessPayload): ScanResultView {
  const { student, attendance, action, duplicate } = payload;
  const isCheckIn = action === "check_in";
  const eyebrow = duplicate
    ? isCheckIn
      ? "Already checked in"
      : "Already checked out"
    : isCheckIn
      ? "Checked in"
      : "Checked out";
  const studentLine = joinMeta([student.student_id, student.department, student.year]);
  const timeLine = isCheckIn
    ? `Checked in at ${attendance.check_in_time}`
    : joinMeta([
        attendance.check_out_time ? `Checked out at ${attendance.check_out_time}` : null,
        attendance.duration_label ? `${attendance.duration_label} on campus` : null,
      ]);
  return {
    tone: "success",
    code: duplicate ? `duplicate_${action}` : action,
    eyebrow,
    title: student.full_name,
    message: payload.message,
    meta: [studentLine, timeLine].filter((line) => line.length > 0),
  };
}

const NOTICE_COPY: Record<string, { eyebrow: string; title: string; fallback: string }> = {
  unrecognized: {
    eyebrow: "Not recognised",
    title: "Face not recognised",
    fallback: "Visit the admin office to register your face.",
  },
  no_face: {
    eyebrow: "No face found",
    title: "No face in the frame",
    fallback: "Look straight at the camera in good light and try again.",
  },
  multiple_faces: {
    eyebrow: "More than one face",
    title: "Only one person at a time",
    fallback: "Step back so only the student scanning is in view.",
  },
  face_too_small: {
    eyebrow: "Too far away",
    title: "Move closer to the camera",
    fallback: "Fill more of the frame with the face and try again.",
  },
  invalid_image: {
    eyebrow: "Photo problem",
    title: "The photo could not be read",
    fallback: "Try scanning again.",
  },
};

function mapHttpError(status: number, payload: unknown): ScanResultView {
  const detail = (payload as { detail?: unknown } | null)?.detail;
  let code = "";
  let message = "";
  if (typeof detail === "string") {
    message = detail;
  } else if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const shaped = detail as { code?: unknown; message?: unknown };
    if (typeof shaped.code === "string") code = shaped.code;
    if (typeof shaped.message === "string") message = shaped.message;
  }

  if (code === "invalid_kiosk_key") {
    return errorView(
      code,
      "Scanner not paired",
      "This scanner is not paired with the server",
      message || "Open scanner settings and enter the kiosk key configured on the server."
    );
  }
  if (code === "file_too_large") {
    return errorView(
      code,
      "Photo too large",
      "That photo was too large to send",
      message || "Move a little closer so the camera captures a smaller image and try again."
    );
  }
  if (code === "recognition_unavailable") {
    return errorView(
      code,
      "Server not ready",
      "Face recognition is not available",
      message || "The server has not loaded its face models yet. Ask an administrator to check the server."
    );
  }
  if (code === "invalid_image") {
    return noticeView(
      code,
      "Photo problem",
      "The photo could not be read",
      message || "Try scanning again."
    );
  }
  if (status >= 500) {
    return errorView(
      "server_error",
      "Server problem",
      "The server ran into a problem",
      "The scan was not recorded. Try again in a moment."
    );
  }
  return errorView(
    code || "request_failed",
    "Scan not accepted",
    "The scan was not accepted",
    message || "Try scanning again."
  );
}

/**
 * Sends one captured frame to POST /api/attendance/scan and always resolves to a
 * displayable result: face, pairing and network outcomes are values, never throws.
 */
export async function scanFace(photo: Blob, kioskKey: string): Promise<ScanResultView> {
  const form = new FormData();
  form.append("image", photo, "scan.jpg");

  // Do not set Content-Type by hand: fetch adds the multipart boundary itself.
  const headers: Record<string, string> = { Accept: "application/json" };
  if (kioskKey) headers["X-Kiosk-Key"] = kioskKey;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SCAN_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch("/api/attendance/scan", {
      method: "POST",
      headers,
      body: form,
      signal: controller.signal,
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    if (aborted) {
      return errorView(
        "timeout",
        "Connection problem",
        "The server took too long",
        "The scan was not recorded. Check that the server is running and try again."
      );
    }
    return errorView(
      "network",
      "Connection problem",
      "Could not reach the server",
      "The scan was not recorded. Check your network connection and that the Rollcall server is running, then try again."
    );
  } finally {
    window.clearTimeout(timer);
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) return mapHttpError(response.status, payload);
  if (!payload || typeof payload !== "object") {
    return errorView(
      "bad_reply",
      "Unexpected reply",
      "The server sent an unreadable reply",
      "Check that this page is served by Rollcall and try again."
    );
  }

  const shaped = payload as Partial<ScanSuccessPayload> & { result?: unknown; message?: unknown };
  if (shaped.result === "success") {
    if (!shaped.student || !shaped.attendance || (shaped.action !== "check_in" && shaped.action !== "check_out")) {
      return errorView(
        "bad_reply",
        "Unexpected reply",
        "The server sent an incomplete result",
        "Open the admin desk to confirm whether this scan was recorded."
      );
    }
    return successView(shaped as ScanSuccessPayload);
  }

  const code = typeof shaped.result === "string" ? shaped.result : "unknown";
  const copy = NOTICE_COPY[code] ?? {
    eyebrow: "Scan not completed",
    title: "The scan could not be completed",
    fallback: "Try scanning again.",
  };
  const message =
    typeof shaped.message === "string" && shaped.message.trim() ? shaped.message.trim() : copy.fallback;
  return noticeView(code, copy.eyebrow, copy.title, message);
}

/** Checks GET /api/health so the header can report server state. */
export async function checkHealth(): Promise<HealthResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch("/api/health", {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => null)) as {
      status?: unknown;
      models_ready?: unknown;
      timezone?: unknown;
    } | null;
    if (!response.ok) {
      return {
        ok: false,
        modelsReady: false,
        timezone: null,
        message: `The server answered with HTTP ${response.status}. Check that this address is the Rollcall server.`,
      };
    }
    if (!payload || payload.status !== "ok") {
      return {
        ok: false,
        modelsReady: false,
        timezone: null,
        message: "The server sent an unexpected reply. Check that this address is the Rollcall server.",
      };
    }
    const modelsReady = payload.models_ready === true;
    const timezone = typeof payload.timezone === "string" ? payload.timezone : null;
    const message = modelsReady
      ? `Server reachable. Face models are ready${timezone ? `. Campus time zone: ${timezone}.` : "."}`
      : "Server reachable, but face models are not loaded. Run scripts/download_models.py on the server and restart it.";
    return { ok: true, modelsReady, timezone, message };
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return {
      ok: false,
      modelsReady: false,
      timezone: null,
      message: aborted
        ? "The server did not answer in time. Check that it is running and try again."
        : "Could not reach the Rollcall server. Check that it is running, then reload this page.",
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export function loadKioskKey(): string {
  try {
    return localStorage.getItem(KIOSK_KEY_STORAGE) ?? "";
  } catch {
    return "";
  }
}

export function saveKioskKey(value: string): void {
  try {
    if (value) localStorage.setItem(KIOSK_KEY_STORAGE, value);
    else localStorage.removeItem(KIOSK_KEY_STORAGE);
  } catch {
    // The key still applies for this page view even if storage is unavailable.
  }
}

function isHistoryEntry(value: unknown): value is ScannerHistoryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<ScannerHistoryEntry>;
  return (
    typeof entry.id === "string" &&
    typeof entry.at === "number" &&
    (entry.tone === "success" || entry.tone === "warning" || entry.tone === "error") &&
    typeof entry.heading === "string" &&
    typeof entry.note === "string"
  );
}

export function loadScanHistory(): ScannerHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isHistoryEntry).slice(0, SCANNER_HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export function saveScanHistory(entries: ScannerHistoryEntry[]): void {
  try {
    localStorage.setItem(HISTORY_STORAGE, JSON.stringify(entries.slice(0, SCANNER_HISTORY_LIMIT)));
  } catch {
    // History is a convenience in this browser; failing to persist it is harmless.
  }
}
