import { Platform } from "react-native";

/**
 * Rollcall Coral palette, mirrored from the admin desk so the scanner and the
 * web app read as one product: warm paper, ink board, one pressed coral signal.
 */
export const colors = {
  paper: "#F8F4F1",
  paper2: "#F1ECE8",
  paper3: "#E8E1DD",
  cotton: "#FDFBF8",
  ink: "#1D1614",
  ink2: "#312926",
  muted: "#59504D",
  mutedStrong: "#49403C",
  placeholder: "#7C716C",
  rule: "#D9D3CF",
  rule2: "#C7BFBA",
  accent: "#EF8B7B",
  accent2: "#B4362B",
  focus: "#B63325",
  board: "#1F1917",
  boardType: "#F6F3EF",
  boardMuted: "#BCB6AF",
  boardRule: "#433B38",
  success: "#197037",
  successSoft: "#E3F4E6",
  successInk: "#09471F",
  error: "#B00C15",
  errorSoft: "#FFE7E4",
  warning: "#9A6000",
  warningInk: "#683C00",
  warningSoft: "#F9EDD5",
  white: "#FFFFFF",
  overlay: "rgba(27, 20, 18, 0.56)",
  coralWash: "rgba(239, 139, 123, 0.2)",
  successBorder: "rgba(25, 112, 55, 0.3)",
  warningBorder: "rgba(154, 96, 0, 0.32)",
  errorBorder: "rgba(176, 12, 21, 0.28)",
  scrim: "rgba(20, 14, 12, 0.06)",
} as const;

export const space = {
  xxs: 4,
  xs: 8,
  sm: 12,
  md: 16,
  lg: 20,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  card: 12,
  control: 10,
  pill: 999,
  mark: 9,
} as const;

export const fonts = {
  body: Platform.select({ ios: "System", android: "sans-serif", default: "System" }),
  strong: Platform.select({ ios: "System", android: "sans-serif-medium", default: "System" }),
  mono: Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" }),
} as const;

export const type = {
  display: { fontSize: 24, lineHeight: 30, fontWeight: "700" as const, letterSpacing: -0.4 },
  title: { fontSize: 19, lineHeight: 25, fontWeight: "600" as const, letterSpacing: -0.2 },
  heading: { fontSize: 17, lineHeight: 23, fontWeight: "600" as const, letterSpacing: -0.15 },
  body: { fontSize: 15, lineHeight: 22, fontWeight: "400" as const },
  bodyStrong: { fontSize: 15, lineHeight: 21, fontWeight: "600" as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: "600" as const },
  caption: { fontSize: 13, lineHeight: 19, fontWeight: "400" as const },
  small: { fontSize: 12, lineHeight: 17, fontWeight: "500" as const },
} as const;
