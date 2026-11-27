import { Platform, StatusBar, View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  resolveSafeAreaPadding,
  type SafeAreaEdge,
} from "./app-safe-area-padding";

export { resolveSafeAreaPadding, type SafeAreaEdge } from "./app-safe-area-padding";

const DEFAULT_EDGES: readonly SafeAreaEdge[] = ["top", "right", "bottom", "left"];

export type AppSafeAreaViewProps = ViewProps & {
  edges?: readonly SafeAreaEdge[];
  className?: string;
};

/**
 * Drop-in SafeAreaView using synchronous context insets so frame 0 never overlaps the status bar.
 */
export default function AppSafeAreaView({
  edges = DEFAULT_EDGES,
  style,
  children,
  ...props
}: AppSafeAreaViewProps) {
  const insets = useSafeAreaInsets();
  const androidFallbackTopInset =
    Platform.OS === "android" ? (StatusBar.currentHeight ?? 0) : 0;

  const paddingStyle = resolveSafeAreaPadding(
    insets,
    edges,
    androidFallbackTopInset,
  );

  return (
    <View {...props} style={[paddingStyle, style]}>
      {children}
    </View>
  );
}
