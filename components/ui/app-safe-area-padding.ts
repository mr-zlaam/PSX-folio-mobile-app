export type SafeAreaEdge = "top" | "right" | "bottom" | "left";

export type SafeAreaInsetsLike = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type SafeAreaPaddingStyle = {
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
};

/**
 * Resolves explicit padding styles from synchronous safe-area insets and requested edges.
 */
export function resolveSafeAreaPadding(
  insets: SafeAreaInsetsLike,
  edges: readonly SafeAreaEdge[],
  androidFallbackTopInset = 0,
): SafeAreaPaddingStyle {
  const edgeSet = new Set(edges);
  const paddingStyle: SafeAreaPaddingStyle = {};

  if (edgeSet.has("top")) {
    paddingStyle.paddingTop = insets.top > 0 ? insets.top : androidFallbackTopInset;
  }
  if (edgeSet.has("right")) {
    paddingStyle.paddingRight = insets.right;
  }
  if (edgeSet.has("bottom")) {
    paddingStyle.paddingBottom = insets.bottom;
  }
  if (edgeSet.has("left")) {
    paddingStyle.paddingLeft = insets.left;
  }

  return paddingStyle;
}
