export interface ScannerConfig {
  /** Base address of the Rollcall server, without a trailing slash. */
  serverUrl: string;
  /** Optional shared key sent as X-Kiosk-Key when the server sets KIOSK_KEY. */
  kioskKey: string;
}

const FALLBACK_SERVER_URL = "http://localhost:8000";

function stripTrailingSlashes(value: string): string {
  return value.replace(/\/+$/, "");
}

/**
 * Accepts what people actually type ("192.168.1.20:8000", "http://host:8000/")
 * and returns a clean base address, or null when it cannot be a server URL.
 */
export function normalizeServerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname) return null;
  let path = stripTrailingSlashes(url.pathname);
  // People often paste the address from the browser bar, which ends in /admin.
  // The API always lives at the server root, so trim that suffix when present.
  path = path.replace(/\/(admin|api)$/i, "");
  const basePath = path === "/" ? "" : path;
  return `${url.protocol}//${url.host}${basePath}`;
}

/** Default address baked in at build time with EXPO_PUBLIC_API_URL. */
export const DEFAULT_SERVER_URL: string = (() => {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  const normalized = normalizeServerUrl(typeof fromEnv === "string" ? fromEnv : "");
  return normalized ?? FALLBACK_SERVER_URL;
})();

export const DEFAULT_CONFIG: ScannerConfig = {
  serverUrl: DEFAULT_SERVER_URL,
  kioskKey: "",
};
