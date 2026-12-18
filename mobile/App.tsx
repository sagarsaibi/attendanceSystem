import Ionicons from "@expo/vector-icons/Ionicons";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { checkHealth, scanFace, type HealthResult, type ScanResultView } from "./src/api";
import { FaceGuide } from "./src/components/FaceGuide";
import { ResultCard } from "./src/components/ResultCard";
import { SettingsSheet } from "./src/components/SettingsSheet";
import { DEFAULT_CONFIG, type ScannerConfig } from "./src/config";
import {
  HISTORY_LIMIT,
  loadConfig,
  loadHistory,
  saveConfig,
  saveHistory,
  type HistoryEntry,
} from "./src/storage";
import { colors, fonts, radius, space, type } from "./src/theme";

type HealthState = { state: "checking" } | { state: "done"; result: HealthResult };

interface StatusPill {
  label: string;
  background: string;
  foreground: string;
  dot: string;
}

const MAX_CONTENT_WIDTH = 520;

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <ScannerScreen />
    </SafeAreaProvider>
  );
}

function toneColor(tone: HistoryEntry["tone"]): string {
  if (tone === "success") return colors.success;
  if (tone === "warning") return colors.warning;
  return colors.error;
}

function formatClock(at: number): string {
  try {
    return new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  } catch {
    return "";
  }
}

function playHaptic(tone: HistoryEntry["tone"]) {
  const feedback =
    tone === "success"
      ? Haptics.NotificationFeedbackType.Success
      : tone === "warning"
        ? Haptics.NotificationFeedbackType.Warning
        : Haptics.NotificationFeedbackType.Error;
  Haptics.notificationAsync(feedback).catch(() => undefined);
}

function ScannerScreen() {
  const cameraRef = useRef<CameraView>(null);
  const [permission, requestPermission, getPermission] = useCameraPermissions();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const [config, setConfig] = useState<ScannerConfig | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [result, setResult] = useState<ScanResultView | null>(null);
  const [scanning, setScanning] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraKey, setCameraKey] = useState(0);
  const [facing, setFacing] = useState<"front" | "back">("front");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [health, setHealth] = useState<HealthState>({ state: "checking" });

  // Restore the saved server address, kiosk key, and recent-scan list.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const [storedConfig, storedHistory] = await Promise.all([loadConfig(), loadHistory()]);
      if (!alive) return;
      setConfig(storedConfig);
      setHistory(storedHistory);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Report server state in the header whenever the address changes.
  const serverUrl = config?.serverUrl ?? null;
  useEffect(() => {
    if (!serverUrl) return;
    let alive = true;
    setHealth({ state: "checking" });
    void checkHealth(serverUrl).then((outcome) => {
      if (alive) setHealth({ state: "done", result: outcome });
    });
    return () => {
      alive = false;
    };
  }, [serverUrl]);

  // Re-check camera permission after the student returns from device settings.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active" && permission && !permission.granted) {
        getPermission().catch(() => undefined);
      }
    });
    return () => subscription.remove();
  }, [getPermission, permission]);

  const activeConfig = config ?? DEFAULT_CONFIG;

  const statusPill: StatusPill = useMemo(() => {
    if (!config || health.state === "checking") {
      return {
        label: "Checking",
        background: colors.paper2,
        foreground: colors.mutedStrong,
        dot: colors.muted,
      };
    }
    const current = health.result;
    if (!current.ok) {
      return {
        label: "Offline",
        background: colors.errorSoft,
        foreground: colors.error,
        dot: colors.error,
      };
    }
    if (!current.modelsReady) {
      return {
        label: "Setup needed",
        background: colors.warningSoft,
        foreground: colors.warningInk,
        dot: colors.warning,
      };
    }
    return {
      label: "Online",
      background: colors.successSoft,
      foreground: colors.successInk,
      dot: colors.success,
    };
  }, [config, health]);

  const cameraHeight = useMemo(() => {
    const contentWidth = Math.min(windowWidth, MAX_CONTENT_WIDTH + space.lg * 2);
    const cardWidth = Math.min(contentWidth - space.lg * 2, MAX_CONTENT_WIDTH);
    return Math.max(280, Math.round(Math.min(cardWidth * 1.14, windowHeight * 0.5)));
  }, [windowHeight, windowWidth]);

  const rememberResult = useCallback((outcome: ScanResultView, at: number) => {
    const entry: HistoryEntry = {
      id: `${at}-${Math.random().toString(36).slice(2, 8)}`,
      at,
      tone: outcome.tone,
      heading: outcome.title,
      note: outcome.tone === "success" ? outcome.eyebrow : outcome.message,
    };
    setHistory((previous) => {
      const next = [entry, ...previous].slice(0, HISTORY_LIMIT);
      void saveHistory(next);
      return next;
    });
  }, []);

  const handleScan = useCallback(async () => {
    if (scanning || !config || !cameraReady || cameraError || !permission?.granted) return;
    const camera = cameraRef.current;
    if (!camera) return;

    setScanning(true);
    try {
      let outcome: ScanResultView;
      let photoUri: string | null = null;
      try {
        const photo = await camera.takePictureAsync({ quality: 0.72 });
        photoUri = photo?.uri ?? null;
      } catch {
        photoUri = null;
      }

      if (!photoUri) {
        outcome = {
          tone: "error",
          code: "camera",
          eyebrow: "Camera problem",
          title: "The camera did not take a photo",
          message: "Hold the phone steady and tap Scan face again.",
          meta: [],
        };
      } else {
        outcome = await scanFace(config, { uri: photoUri });
      }

      const at = Date.now();
      setResult(outcome);
      playHaptic(outcome.tone);
      rememberResult(outcome, at);
    } finally {
      setScanning(false);
    }
  }, [cameraError, cameraReady, config, permission, rememberResult, scanning]);

  const retryCamera = useCallback(() => {
    setCameraError(null);
    setCameraReady(false);
    setCameraKey((value) => value + 1);
  }, []);

  const flipCamera = useCallback(() => {
    setCameraReady(false);
    setCameraError(null);
    setFacing((value) => (value === "front" ? "back" : "front"));
    setCameraKey((value) => value + 1);
  }, []);

  const askForCamera = useCallback(() => {
    requestPermission().catch(() => undefined);
  }, [requestPermission]);

  const openDeviceSettings = useCallback(() => {
    Linking.openSettings().catch(() => undefined);
  }, []);

  const handleSaveSettings = useCallback((next: ScannerConfig) => {
    setConfig(next);
    setSettingsOpen(false);
    void saveConfig(next);
  }, []);

  const dismissResult = useCallback(() => setResult(null), []);
  const clearHistory = useCallback(() => {
    setHistory([]);
    void saveHistory([]);
  }, []);

  const canScan = Boolean(config) && Boolean(permission?.granted) && cameraReady && !cameraError && !scanning;
  const isWeb = Platform.OS === "web";

  let cameraBody;
  if (!permission) {
    cameraBody = (
      <View style={styles.panel}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.panelTitle}>Preparing the camera…</Text>
      </View>
    );
  } else if (!permission.granted) {
    const blocked = !permission.canAskAgain && !isWeb;
    const copy = blocked
      ? "Camera access is turned off for Rollcall. Allow it in this device's settings, then come back to the scanner."
      : isWeb
        ? "Allow camera access for this site in your browser, then try again. Rollcall uses the camera only to capture a face for attendance."
        : "Rollcall uses the camera only to capture a face for attendance. Photos are sent to your server for matching and are not saved by Rollcall.";
    cameraBody = (
      <View style={styles.panel}>
        <View style={styles.panelIcon}>
          <Ionicons name="camera-outline" size={26} color={colors.accent} />
        </View>
        <Text style={styles.panelTitle}>{blocked ? "Camera access is off" : "Camera access is needed"}</Text>
        <Text style={styles.panelCopy}>{copy}</Text>
        <Pressable
          onPress={blocked ? openDeviceSettings : askForCamera}
          style={({ pressed }) => [styles.panelButton, pressed && styles.panelButtonPressed]}
          accessibilityRole="button"
        >
          <Text style={styles.panelButtonText}>{blocked ? "Open device settings" : "Allow camera"}</Text>
        </Pressable>
      </View>
    );
  } else if (cameraError) {
    cameraBody = (
      <View style={styles.panel}>
        <View style={styles.panelIcon}>
          <Ionicons name="warning-outline" size={26} color={colors.accent} />
        </View>
        <Text style={styles.panelTitle}>The camera could not start</Text>
        <Text style={styles.panelCopy}>
          {cameraError} Close any other app using the camera, then try again.
        </Text>
        <Pressable
          onPress={retryCamera}
          style={({ pressed }) => [styles.panelButton, pressed && styles.panelButtonPressed]}
          accessibilityRole="button"
        >
          <Text style={styles.panelButtonText}>Try again</Text>
        </Pressable>
      </View>
    );
  } else {
    cameraBody = (
      <>
        <CameraView
          key={cameraKey}
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          facing={facing}
          animateShutter={false}
          onCameraReady={() => setCameraReady(true)}
          onMountError={(event) => {
            setCameraReady(false);
            setCameraError(event.message || "The camera reported an unknown error.");
          }}
        />
        <FaceGuide active={cameraReady && !scanning} height={cameraHeight} />

        <View style={styles.cameraTop} pointerEvents="box-none">
          <View style={styles.cameraChip}>
            <Ionicons name="scan-outline" size={14} color={colors.boardType} />
            <Text style={styles.cameraChipText}>
              {scanning ? "Checking face" : cameraReady ? "Camera ready" : "Starting camera"}
            </Text>
          </View>
          <Pressable
            onPress={flipCamera}
            disabled={scanning}
            hitSlop={8}
            style={({ pressed }) => [
              styles.flipButton,
              pressed && styles.flipButtonPressed,
              scanning && styles.disabled,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Switch to the ${facing === "front" ? "rear" : "front"} camera`}
          >
            <Ionicons name="camera-reverse-outline" size={20} color={colors.boardType} />
          </Pressable>
        </View>

        {!cameraReady ? (
          <View style={styles.cameraNotice} pointerEvents="none">
            <ActivityIndicator color={colors.boardType} />
            <Text style={styles.cameraNoticeText}>Starting the camera…</Text>
          </View>
        ) : null}

        {scanning ? (
          <View style={styles.scanningOverlay} pointerEvents="none" accessibilityLiveRegion="polite">
            <ActivityIndicator size="large" color={colors.boardType} />
            <Text style={styles.scanningText}>Checking face…</Text>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <View style={styles.header}>
        <View style={styles.brand}>
          <View style={styles.brandMark}>
            <Ionicons name="checkmark" size={21} color={colors.accent} />
          </View>
          <View>
            <Text style={styles.brandName}>Rollcall</Text>
            <Text style={styles.brandTag}>Attendance scanner</Text>
          </View>
        </View>
        <View style={styles.headerActions}>
          <Pressable
            onPress={() => setSettingsOpen(true)}
            style={({ pressed }) => [
              styles.statusPill,
              { backgroundColor: statusPill.background },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Server status: ${statusPill.label}. Open scanner settings`}
          >
            <View style={[styles.statusDot, { backgroundColor: statusPill.dot }]} />
            <Text style={[styles.statusText, { color: statusPill.foreground }]}>{statusPill.label}</Text>
          </Pressable>
          <Pressable
            onPress={() => setSettingsOpen(true)}
            hitSlop={6}
            style={({ pressed }) => [styles.iconButton, pressed && styles.iconButtonPressed]}
            accessibilityRole="button"
            accessibilityLabel="Scanner settings"
          >
            <Ionicons name="settings-outline" size={21} color={colors.ink} />
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={[styles.cameraCard, { height: cameraHeight }]}>{cameraBody}</View>

        {result ? (
          <ResultCard result={result} onDismiss={dismissResult} onOpenSettings={() => setSettingsOpen(true)} />
        ) : (
          <View style={styles.intro}>
            <Text style={styles.introTitle}>Scan a face to mark attendance</Text>
            <Text style={styles.introCopy}>
              The first scan checks a student in; the next scan checks them out. Only active,
              registered students are matched.
            </Text>
          </View>
        )}

        <Pressable
          onPress={() => {
            void handleScan();
          }}
          disabled={!canScan}
          style={({ pressed }) => [
            styles.scanButton,
            !canScan && styles.scanButtonDisabled,
            pressed && canScan && styles.scanButtonPressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={scanning ? "Checking face" : result ? "Scan next face" : "Scan face"}
          accessibilityState={{ disabled: !canScan, busy: scanning }}
        >
          {scanning ? (
            <ActivityIndicator color={colors.boardType} />
          ) : (
            <Ionicons name="camera-outline" size={22} color={colors.boardType} />
          )}
          <Text style={styles.scanButtonText}>
            {scanning ? "Checking face…" : result ? "Scan next face" : "Scan face"}
          </Text>
        </Pressable>

        {history.length > 0 ? (
          <View style={styles.history}>
            <View style={styles.historyHead}>
              <Text style={styles.historyTitle}>Recent on this device</Text>
              <Pressable
                onPress={clearHistory}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Clear recent scans"
              >
                <Text style={styles.historyClear}>Clear</Text>
              </Pressable>
            </View>
            <View style={styles.historyList}>
              {history.map((entry, index) => (
                <View
                  key={entry.id}
                  style={[styles.historyRow, index > 0 && styles.historyRowDivided]}
                >
                  <Ionicons
                    name={
                      entry.tone === "success"
                        ? "checkmark-circle"
                        : entry.tone === "warning"
                          ? "alert-circle"
                          : "close-circle"
                    }
                    size={18}
                    color={toneColor(entry.tone)}
                  />
                  <View style={styles.historyText}>
                    <Text style={styles.historyHeading} numberOfLines={1}>
                      {entry.heading}
                    </Text>
                    <Text style={styles.historyNote} numberOfLines={1}>
                      {entry.note}
                    </Text>
                  </View>
                  <Text style={styles.historyTime}>{formatClock(entry.at)}</Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        <Text style={styles.footnote}>
          Faces are matched on your Rollcall server. This device keeps only the settings and the
          recent list above.
        </Text>
      </ScrollView>

      <SettingsSheet
        visible={settingsOpen}
        config={activeConfig}
        onClose={() => setSettingsOpen(false)}
        onSave={handleSaveSettings}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.paper,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
    paddingBottom: space.sm,
    width: "100%",
    maxWidth: MAX_CONTENT_WIDTH + space.lg * 2,
    alignSelf: "center",
  },
  brand: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flexShrink: 1,
  },
  brandMark: {
    width: 36,
    height: 36,
    borderRadius: radius.mark,
    backgroundColor: colors.board,
    alignItems: "center",
    justifyContent: "center",
  },
  brandName: {
    ...type.heading,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  brandTag: {
    ...type.small,
    fontWeight: "400",
    color: colors.muted,
    marginTop: -1,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 11,
    borderRadius: radius.pill,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: radius.pill,
  },
  statusText: {
    ...type.small,
    fontFamily: fonts.strong,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  iconButtonPressed: {
    backgroundColor: colors.paper2,
  },
  pressed: {
    opacity: 0.7,
  },
  scroll: {
    flex: 1,
  },
  content: {
    width: "100%",
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: "center",
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl,
    gap: space.md,
  },
  cameraCard: {
    width: "100%",
    backgroundColor: colors.board,
    borderRadius: 18,
    overflow: "hidden",
  },
  cameraTop: {
    position: "absolute",
    top: 14,
    left: 14,
    right: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  cameraChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "rgba(31, 25, 23, 0.72)",
    borderRadius: radius.pill,
    paddingHorizontal: 11,
    paddingVertical: 7,
  },
  cameraChipText: {
    ...type.small,
    color: colors.boardType,
    fontFamily: fonts.strong,
  },
  flipButton: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: "rgba(31, 25, 23, 0.72)",
    borderWidth: 1,
    borderColor: "rgba(246, 243, 239, 0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  flipButtonPressed: {
    backgroundColor: "rgba(49, 41, 38, 0.9)",
  },
  disabled: {
    opacity: 0.5,
  },
  cameraNotice: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  cameraNoticeText: {
    ...type.caption,
    color: colors.boardMuted,
  },
  scanningOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(27, 20, 18, 0.58)",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
  },
  scanningText: {
    ...type.bodyStrong,
    color: colors.boardType,
    fontFamily: fonts.strong,
  },
  panel: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xl,
    gap: space.sm,
  },
  panelIcon: {
    width: 56,
    height: 56,
    borderRadius: radius.pill,
    backgroundColor: colors.coralWash,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: space.xxs,
  },
  panelTitle: {
    ...type.title,
    color: colors.boardType,
    fontFamily: fonts.strong,
    textAlign: "center",
  },
  panelCopy: {
    ...type.caption,
    color: colors.boardMuted,
    textAlign: "center",
    maxWidth: 340,
  },
  panelButton: {
    marginTop: space.xs,
    minHeight: 46,
    paddingHorizontal: space.lg,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  panelButtonPressed: {
    backgroundColor: "#E37B6B",
  },
  panelButtonText: {
    ...type.bodyStrong,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  intro: {
    gap: 6,
    paddingHorizontal: space.xxs,
  },
  introTitle: {
    ...type.title,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  introCopy: {
    ...type.body,
    color: colors.mutedStrong,
  },
  scanButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: 54,
    borderRadius: radius.card,
    backgroundColor: colors.board,
    paddingHorizontal: space.lg,
    shadowColor: colors.ink,
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  scanButtonPressed: {
    backgroundColor: colors.ink2,
    transform: [{ translateY: 1 }],
  },
  scanButtonDisabled: {
    opacity: 0.5,
  },
  scanButtonText: {
    ...type.heading,
    color: colors.boardType,
    fontFamily: fonts.strong,
  },
  history: {
    marginTop: space.xs,
    backgroundColor: colors.cotton,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.rule,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
    paddingBottom: space.xxs,
  },
  historyHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: space.xxs,
  },
  historyTitle: {
    ...type.label,
    color: colors.ink2,
    fontFamily: fonts.strong,
  },
  historyClear: {
    ...type.small,
    color: colors.mutedStrong,
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  historyList: {
    gap: 0,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingVertical: 10,
  },
  historyRowDivided: {
    borderTopWidth: 1,
    borderTopColor: colors.rule,
  },
  historyText: {
    flex: 1,
    minWidth: 0,
  },
  historyHeading: {
    ...type.bodyStrong,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  historyNote: {
    ...type.small,
    fontWeight: "400",
    color: colors.muted,
    marginTop: 1,
  },
  historyTime: {
    ...type.small,
    color: colors.muted,
    fontVariant: ["tabular-nums"],
  },
  footnote: {
    ...type.small,
    fontWeight: "400",
    color: colors.muted,
    textAlign: "center",
    paddingHorizontal: space.sm,
    lineHeight: 18,
  },
});
