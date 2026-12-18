import AsyncStorage from "@react-native-async-storage/async-storage";

import type { ScanTone } from "./api";
import { DEFAULT_CONFIG, normalizeServerUrl, type ScannerConfig } from "./config";

const CONFIG_KEY = "rollcall.scanner.config.v1";
const HISTORY_KEY = "rollcall.scanner.history.v1";

export const HISTORY_LIMIT = 6;

export interface HistoryEntry {
  id: string;
  /** Epoch milliseconds for the moment the result arrived on this device. */
  at: number;
  tone: ScanTone;
  heading: string;
  note: string;
}

export async function loadConfig(): Promise<ScannerConfig> {
  try {
    const raw = await AsyncStorage.getItem(CONFIG_KEY);
    if (!raw) return DEFAULT_CONFIG;
    const parsed = JSON.parse(raw) as Partial<ScannerConfig> | null;
    const serverUrl =
      parsed && typeof parsed.serverUrl === "string" ? normalizeServerUrl(parsed.serverUrl) : null;
    return {
      serverUrl: serverUrl ?? DEFAULT_CONFIG.serverUrl,
      kioskKey: parsed && typeof parsed.kioskKey === "string" ? parsed.kioskKey : "",
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function saveConfig(config: ScannerConfig): Promise<void> {
  try {
    await AsyncStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Settings still apply for this session even if storage is unavailable.
  }
}

function isHistoryEntry(value: unknown): value is HistoryEntry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<HistoryEntry>;
  return (
    typeof entry.id === "string" &&
    typeof entry.at === "number" &&
    (entry.tone === "success" || entry.tone === "warning" || entry.tone === "error") &&
    typeof entry.heading === "string" &&
    typeof entry.note === "string"
  );
}

export async function loadHistory(): Promise<HistoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isHistoryEntry).slice(0, HISTORY_LIMIT);
  } catch {
    return [];
  }
}

export async function saveHistory(entries: HistoryEntry[]): Promise<void> {
  try {
    await AsyncStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, HISTORY_LIMIT)));
  } catch {
    // History is a convenience on this device; failing to persist it is harmless.
  }
}
