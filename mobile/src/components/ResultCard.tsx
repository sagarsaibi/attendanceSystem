import Ionicons from "@expo/vector-icons/Ionicons";
import type { ComponentProps } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import type { ScanResultView, ScanTone } from "../api";
import { colors, fonts, radius, space, type } from "../theme";

type IconName = ComponentProps<typeof Ionicons>["name"];

const ICONS: Record<string, IconName> = {
  check_in: "enter-outline",
  check_out: "exit-outline",
  duplicate_check_in: "checkmark-circle-outline",
  duplicate_check_out: "checkmark-circle-outline",
  unrecognized: "help-circle-outline",
  no_face: "scan-outline",
  multiple_faces: "people-outline",
  face_too_small: "resize-outline",
  invalid_image: "image-outline",
  invalid_kiosk_key: "key-outline",
  recognition_unavailable: "server-outline",
  file_too_large: "cloud-upload-outline",
  network: "cloud-offline-outline",
  timeout: "cloud-offline-outline",
  camera: "camera-outline",
  server_error: "alert-circle-outline",
  bad_reply: "alert-circle-outline",
};

const TONE_STYLES: Record<
  ScanTone,
  { strong: string; soft: string; border: string }
> = {
  success: { strong: colors.success, soft: colors.successSoft, border: colors.successBorder },
  warning: { strong: colors.warning, soft: colors.warningSoft, border: colors.warningBorder },
  error: { strong: colors.error, soft: colors.errorSoft, border: colors.errorBorder },
};

interface ResultCardProps {
  result: ScanResultView;
  onDismiss: () => void;
  onOpenSettings: () => void;
}

/** The answer to one scan: who it was and what changed, or what went wrong. */
export function ResultCard({ result, onDismiss, onOpenSettings }: ResultCardProps) {
  const tone = TONE_STYLES[result.tone];
  const icon = ICONS[result.code] ?? "alert-circle-outline";

  return (
    <View
      style={[styles.card, { borderColor: tone.border }]}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${result.eyebrow}. ${result.title}. ${result.message}`}
    >
      <View style={styles.head}>
        <View style={[styles.badge, { backgroundColor: tone.soft }]}>
          <Ionicons name={icon} size={22} color={tone.strong} />
        </View>
        <View style={styles.headText}>
          <Text style={[styles.eyebrow, { color: tone.strong }]}>{result.eyebrow}</Text>
          <Text style={styles.title}>{result.title}</Text>
        </View>
        <Pressable
          onPress={onDismiss}
          hitSlop={12}
          style={({ pressed }) => [styles.dismiss, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Dismiss result"
        >
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>

      <Text style={styles.message}>{result.message}</Text>

      {result.meta.length > 0 ? (
        <View style={styles.metaList}>
          {result.meta.map((line) => (
            <Text key={line} style={styles.metaLine}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}

      {result.code === "invalid_kiosk_key" ? (
        <Pressable
          onPress={onOpenSettings}
          style={({ pressed }) => [styles.settingsLink, pressed && styles.pressed]}
          accessibilityRole="button"
        >
          <Ionicons name="settings-outline" size={16} color={colors.ink} />
          <Text style={styles.settingsLinkText}>Open scanner settings</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.cotton,
    borderRadius: radius.card,
    borderWidth: 1,
    padding: space.md,
    gap: space.xs,
  },
  head: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: space.sm,
  },
  badge: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  headText: {
    flex: 1,
    paddingTop: 1,
  },
  eyebrow: {
    ...type.label,
    fontFamily: fonts.strong,
  },
  title: {
    ...type.title,
    color: colors.ink,
    fontFamily: fonts.strong,
    marginTop: 1,
  },
  dismiss: {
    width: 32,
    height: 32,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -2,
    marginRight: -4,
  },
  pressed: {
    opacity: 0.65,
  },
  message: {
    ...type.body,
    color: colors.ink2,
    marginTop: space.xxs,
  },
  metaList: {
    marginTop: space.xxs,
    paddingTop: space.xs,
    borderTopWidth: 1,
    borderTopColor: colors.rule,
    gap: 2,
  },
  metaLine: {
    ...type.caption,
    color: colors.mutedStrong,
  },
  settingsLink: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: 6,
    marginTop: space.xs,
    minHeight: 40,
    paddingHorizontal: space.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule2,
    backgroundColor: colors.cotton,
  },
  settingsLinkText: {
    ...type.label,
    color: colors.ink,
    fontFamily: fonts.strong,
  },
});
