import "@/src/lib/patch-touchable-ripple";
import "@/src/lib/warm-cache";
import React from "react";
import { AppState } from "react-native";
import { Stack } from "expo-router";
import { BottomSheetModalProvider } from "@/components/ui/app-bottom-sheet-modal";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useColorScheme } from "nativewind";
import { ensureFreshDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { APP_COLORS } from "@/src/theme/colors";
import "../global.css";

export default function RootLayout() {
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const stackBackgroundColor = isDarkMode
    ? APP_COLORS.app.bgDark
    : APP_COLORS.app.bg;

  React.useEffect(() => {
    void SystemUI.setBackgroundColorAsync(stackBackgroundColor);
  }, [stackBackgroundColor]);

  React.useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void ensureFreshDpsMarketStatus().catch(() => null);
      }
    });

    return () => {
      subscription.remove();
    };
  }, []);

  return (
    <GestureHandlerRootView
      style={{
        flex: 1,
        backgroundColor: stackBackgroundColor,
      }}
    >
      <BottomSheetModalProvider>
        <StatusBar
          style={isDarkMode ? "light" : "dark"}
        />
        <Stack
          screenOptions={{
            headerShown: false,
            freezeOnBlur: true,
            contentStyle: {
              backgroundColor: stackBackgroundColor,
            },
          }}
        />
      </BottomSheetModalProvider>
    </GestureHandlerRootView>
  );
}
