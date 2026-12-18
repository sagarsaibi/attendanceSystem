import Ionicons from "@expo/vector-icons/Ionicons";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { checkHealth, type HealthResult } from "../api";
import { normalizeServerUrl, type ScannerConfig } from "../config";
import { colors, fonts, radius, space, type } from "../theme";

interface SettingsSheetProps {
  visible: boolean;
  config: ScannerConfig;
  onClose: () => void;
  onSave: (config: ScannerConfig) => void;
}

const URL_EXAMPLE = "http://192.168.1.20:8000";

/** Bottom sheet for the two things a scanner needs: where the server is and its kiosk key. */
export function SettingsSheet({ visible, config, onClose, onSave }: SettingsSheetProps) {
  const insets = useSafeAreaInsets();
  const [url, setUrl] = useState(config.serverUrl);
  const [kioskKey, setKioskKey] = useState(config.kioskKey);
  const [showKey, setShowKey] = useState(false);
  const [urlFocused, setUrlFocused] = useState(false);
  const [keyFocused, setKeyFocused] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<HealthResult | null>(null);

  useEffect(() => {
    if (!visible) return;
    setUrl(config.serverUrl);
    setKioskKey(config.kioskKey);
    setShowKey(false);
    setUrlFocused(false);
    setKeyFocused(false);
    setUrlError(null);
    setTesting(false);
    setTest(null);
  }, [visible, config.serverUrl, config.kioskKey]);

  const handleUrlChange = (value: string) => {
    setUrl(value);
    setUrlError(null);
    setTest(null);
  };

  const runTest = async () => {
    const normalized = normalizeServerUrl(url);
    if (!normalized) {
      setUrlError(`Enter the server address, for example ${URL_EXAMPLE}.`);
      return;
    }
    setUrlError(null);
    setTest(null);
    setTesting(true);
    const outcome = await checkHealth(normalized);
    setTesting(false);
    setTest(outcome);
  };

  const handleSave = () => {
    const normalized = normalizeServerUrl(url);
    if (!normalized) {
      setUrlError(`Enter the server address, for example ${URL_EXAMPLE}.`);
      return;
    }
    onSave({ serverUrl: normalized, kioskKey: kioskKey.trim() });
  };

  const testGood = test !== null && test.ok && test.modelsReady;
  const testWarn = test !== null && test.ok && !test.modelsReady;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.root}
      >
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close scanner settings"
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, space.sm) + space.xs },
          ]}
        >
          <View style={styles.sheetHead}>
            <View style={styles.sheetHeadText}>
              <Text style={styles.sheetTitle}>Scanner settings</Text>
              <Text style={styles.sheetCopy}>
                Point the scanner at your Rollcall server. These settings stay on this device.
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={12}
              style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Close scanner settings"
            >
              <Ionicons name="close" size={22} color={colors.ink2} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            bounces={false}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.form}
          >
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Server address</Text>
              <TextInput
                value={url}
                onChangeText={handleUrlChange}
                onFocus={() => setUrlFocused(true)}
                onBlur={() => setUrlFocused(false)}
                placeholder={URL_EXAMPLE}
                placeholderTextColor={colors.placeholder}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                keyboardType="url"
                textContentType="URL"
                returnKeyType="done"
                style={[
                  styles.input,
                  urlFocused && styles.inputFocused,
                  urlError ? styles.inputInvalid : null,
                ]}
                accessibilityLabel="Server address"
              />
              {urlError ? (
                <Text style={styles.fieldError}>{urlError}</Text>
              ) : (
                <Text style={styles.fieldHelp}>
                  The base address shown when the server starts, including http:// or https://.
                </Text>
              )}
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>
                Kiosk key <Text style={styles.fieldLabelSoft}>(optional)</Text>
              </Text>
              <View style={[styles.keyRow, keyFocused && styles.inputFocused]}>
                <TextInput
                  value={kioskKey}
                  onChangeText={setKioskKey}
                  onFocus={() => setKeyFocused(true)}
                  onBlur={() => setKeyFocused(false)}
                  placeholder="Only if the server sets KIOSK_KEY"
                  placeholderTextColor={colors.placeholder}
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  secureTextEntry={!showKey}
                  returnKeyType="done"
                  style={styles.keyInput}
                  accessibilityLabel="Kiosk key"
                />
                <Pressable
                  onPress={() => setShowKey((value) => !value)}
                  hitSlop={10}
                  style={styles.keyToggle}
                  accessibilityRole="button"
                  accessibilityLabel={showKey ? "Hide kiosk key" : "Show kiosk key"}
                >
                  <Ionicons
                    name={showKey ? "eye-off-outline" : "eye-outline"}
                    size={20}
                    color={colors.ink2}
                  />
                </Pressable>
              </View>
              <Text style={styles.fieldHelp}>
                Leave blank unless the server uses a kiosk key. Every paired scanner must send the
                same one.
              </Text>
            </View>

            <Pressable
              onPress={() => {
                void runTest();
              }}
              disabled={testing}
              style={({ pressed }) => [
                styles.secondaryButton,
                pressed && styles.secondaryButtonPressed,
                testing && styles.disabled,
              ]}
              accessibilityRole="button"
              accessibilityState={{ busy: testing, disabled: testing }}
            >
              {testing ? (
                <ActivityIndicator size="small" color={colors.ink} />
              ) : (
                <Ionicons name="pulse-outline" size={18} color={colors.ink} />
              )}
              <Text style={styles.secondaryButtonText}>
                {testing ? "Checking the server…" : "Test connection"}
              </Text>
            </Pressable>

            {test ? (
              <View
                style={[
                  styles.testPanel,
                  testGood
                    ? styles.testPanelGood
                    : testWarn
                      ? styles.testPanelWarn
                      : styles.testPanelBad,
                ]}
                accessibilityLiveRegion="polite"
              >
                <Ionicons
                  name={testGood ? "checkmark-circle" : "alert-circle"}
                  size={18}
                  color={testGood ? colors.success : testWarn ? colors.warning : colors.error}
                  style={styles.testIcon}
                />
                <Text style={styles.testText}>{test.message}</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable
              onPress={onClose}
              style={({ pressed }) => [styles.quietButton, pressed && styles.pressed]}
              accessibilityRole="button"
            >
              <Text style={styles.quietButtonText}>Cancel</Text>
            </Pressable>
            <Pressable
              onPress={handleSave}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.primaryButtonPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.primaryButtonText}>Save settings</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.overlay,
  },
  sheet: {
    width: "100%",
    maxWidth: 560,
    maxHeight: "92%",
    alignSelf: "center",
    backgroundColor: colors.paper,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
  },
  sheetHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
    marginBottom: space.md,
  },
  sheetHeadText: {
    flex: 1,
  },
  sheetTitle: {
    ...type.title,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  sheetCopy: {
    ...type.caption,
    color: colors.muted,
    marginTop: space.xxs,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -4,
    marginRight: -6,
  },
  pressed: {
    opacity: 0.6,
  },
  form: {
    gap: space.md,
    paddingBottom: space.md,
  },
  field: {
    gap: 6,
  },
  fieldLabel: {
    ...type.label,
    color: colors.ink2,
    fontFamily: fonts.strong,
  },
  fieldLabelSoft: {
    ...type.caption,
    color: colors.muted,
    fontWeight: "400",
  },
  input: {
    minHeight: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule2,
    backgroundColor: colors.cotton,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
    fontFamily: fonts.body,
  },
  inputFocused: {
    borderColor: colors.focus,
  },
  inputInvalid: {
    borderColor: colors.error,
  },
  fieldHelp: {
    ...type.small,
    fontWeight: "400",
    color: colors.muted,
  },
  fieldError: {
    ...type.small,
    color: colors.error,
  },
  keyRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule2,
    backgroundColor: colors.cotton,
  },
  keyInput: {
    flex: 1,
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.ink,
    fontFamily: fonts.body,
  },
  keyToggle: {
    width: 44,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule2,
    backgroundColor: colors.cotton,
  },
  secondaryButtonPressed: {
    backgroundColor: colors.paper2,
  },
  secondaryButtonText: {
    ...type.bodyStrong,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
  disabled: {
    opacity: 0.65,
  },
  testPanel: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.xs,
    borderRadius: radius.control,
    borderWidth: 1,
    paddingHorizontal: space.sm,
    paddingVertical: 10,
  },
  testPanelGood: {
    backgroundColor: colors.successSoft,
    borderColor: colors.successBorder,
  },
  testPanelWarn: {
    backgroundColor: colors.warningSoft,
    borderColor: colors.warningBorder,
  },
  testPanelBad: {
    backgroundColor: colors.errorSoft,
    borderColor: colors.errorBorder,
  },
  testIcon: {
    marginTop: 1,
  },
  testText: {
    ...type.caption,
    color: colors.ink,
    flex: 1,
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.rule,
  },
  quietButton: {
    minHeight: 50,
    paddingHorizontal: space.md,
    borderRadius: radius.control,
    alignItems: "center",
    justifyContent: "center",
  },
  quietButtonText: {
    ...type.bodyStrong,
    color: colors.ink2,
    fontFamily: fonts.strong,
  },
  primaryButton: {
    flex: 1,
    minHeight: 50,
    borderRadius: radius.control,
    backgroundColor: colors.board,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.md,
  },
  primaryButtonPressed: {
    backgroundColor: colors.ink2,
  },
  primaryButtonText: {
    ...type.bodyStrong,
    color: colors.boardType,
    fontFamily: fonts.strong,
  },
});
