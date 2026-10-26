import * as ReactNative from "react-native";
import {
  configureReanimatedLogger,
  ReanimatedLogLevel,
} from "react-native-reanimated";

type MutableReactNativeModule = {
  TouchableOpacity?: unknown;
  InteractionManager?: unknown;
};

declare global {
  var __PSX_TOUCHABLE_RIPPLE_PATCHED__: boolean | undefined;
}

const IGNORED_WARN_SUBSTRINGS = [
  "ImageBackground is deprecated and will be removed in a future release",
  "[Reanimated] Dependencies should only be used on the web",
  "[Reanimated] Reading from `value` during component render",
];

if (!globalThis.__PSX_TOUCHABLE_RIPPLE_PATCHED__) {
  const originalConsoleWarn = console.warn.bind(console);
  console.warn = (...args: unknown[]) => {
    const firstArg = typeof args[0] === "string" ? args[0] : "";
    if (
      IGNORED_WARN_SUBSTRINGS.some((substring) => firstArg.includes(substring))
    ) {
      return;
    }
    originalConsoleWarn(...args);
  };

  try {
    configureReanimatedLogger({
      level: ReanimatedLogLevel.error,
      strict: false,
    });
  } catch {
    // Ignore logger config errors on unsupported environments.
  }

  try {
    ReactNative.LogBox?.ignoreLogs(IGNORED_WARN_SUBSTRINGS);
  } catch {
    // Ignore LogBox errors in non-RN test environments.
  }

  // Require RippleTouchableOpacity after console.warn is wrapped so NativeWind's
  //jsx-runtime initialization (which reads ReactNative.ImageBackground) does not warn.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const RippleTouchableOpacity = require("@/components/ui/ripple-touchable-opacity").default;

  const reactNativeModule = ReactNative as unknown as MutableReactNativeModule;

  try {
    Object.defineProperty(reactNativeModule, "TouchableOpacity", {
      configurable: true,
      writable: true,
      value: RippleTouchableOpacity,
    });
  } catch {
    reactNativeModule.TouchableOpacity = RippleTouchableOpacity;
  }

  // React Native 0.88 removed InteractionManager (throwing an invariant in __DEV__),
  // but react-native-draggable-flatlist still calls InteractionManager.runAfterInteractions.
  const interactionManagerShim = {
    runAfterInteractions(task?: (() => unknown) | { gen?: () => unknown }) {
      let rafId: number | null = null;
      const promise = new Promise<void>((resolve) => {
        rafId = requestAnimationFrame(() => {
          try {
            if (typeof task === "function") {
              task();
            } else if (task && typeof task.gen === "function") {
              task.gen();
            }
          } finally {
            resolve();
          }
        });
      });

      return {
        then: promise.then.bind(promise),
        done: promise.then.bind(promise),
        cancel: () => {
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
          }
        },
      };
    },
    createInteractionHandle() {
      return 1;
    },
    clearInteractionHandle() {},
    setDeadline() {},
  };

  try {
    Object.defineProperty(reactNativeModule, "InteractionManager", {
      configurable: true,
      writable: true,
      value: interactionManagerShim,
    });
  } catch {
    reactNativeModule.InteractionManager = interactionManagerShim;
  }

  globalThis.__PSX_TOUCHABLE_RIPPLE_PATCHED__ = true;
}
