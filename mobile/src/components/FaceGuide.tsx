import { useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";

import { colors } from "../theme";

interface FaceGuideProps {
  /** True while the preview is live and no scan is in flight. */
  active: boolean;
  /** Height of the camera card, used to keep the oval inside the frame. */
  height: number;
}

const CORNER_SIZE = 26;

/**
 * Viewfinder overlay: four corner brackets plus a face-shaped oval the student
 * lines up with. Purely visual, so it never intercepts touches.
 */
export function FaceGuide({ active, height }: FaceGuideProps) {
  const [width, setWidth] = useState(0);
  const tint = active ? colors.boardType : "rgba(246, 243, 239, 0.4)";

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (Math.abs(next - width) > 0.5) setWidth(next);
  };

  const ovalWidth = width > 0 ? Math.min(width * 0.56, height * 0.5) : 0;
  const insetX = Math.max(18, width * 0.1);
  const insetY = Math.max(18, height * 0.11);
  const corner = (edge: "tl" | "tr" | "bl" | "br") => [styles.corner, cornerStyles[edge], { borderColor: tint }];

  return (
    <View pointerEvents="none" style={styles.layer} onLayout={onLayout}>
      {width > 0 ? (
        <>
          <View
            style={[
              styles.oval,
              { width: ovalWidth, height: ovalWidth / 0.8, borderColor: tint, marginTop: -ovalWidth / 0.8 / 2 },
            ]}
          />
          <View style={[corner("tl"), { top: insetY, left: insetX }]} />
          <View style={[corner("tr"), { top: insetY, right: insetX }]} />
          <View style={[corner("bl"), { bottom: insetY, left: insetX }]} />
          <View style={[corner("br"), { bottom: insetY, right: insetX }]} />
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  oval: {
    position: "absolute",
    top: "50%",
    alignSelf: "center",
    borderRadius: 999,
    borderWidth: 2.5,
  },
  corner: {
    position: "absolute",
    width: CORNER_SIZE,
    height: CORNER_SIZE,
    borderWidth: 0,
  },
});

const cornerStyles = StyleSheet.create({
  tl: { borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 12 },
  tr: { borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 12 },
  bl: { borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 12 },
  br: { borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 12 },
});
