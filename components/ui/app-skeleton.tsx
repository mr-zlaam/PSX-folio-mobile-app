import { APP_COLORS } from "@/src/theme/colors";
import { useColorScheme } from "nativewind";
import React from "react";
import { LayoutChangeEvent, View, ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

type AppSkeletonBlockProps = {
  width?: number | `${number}%` | "100%";
  height?: number;
  borderRadius?: number;
  className?: string;
  style?: ViewStyle;
};

export function AppSkeletonBlock({
  width = "100%",
  height = 12,
  borderRadius = 10,
  className,
  style,
}: AppSkeletonBlockProps) {
  const shimmerProgress = useSharedValue(0);

  React.useEffect(() => {
    shimmerProgress.value = 0;
    shimmerProgress.value = withRepeat(
      withTiming(1, {
        duration: 1100,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    return () => {
      cancelAnimation(shimmerProgress);
    };
  }, [shimmerProgress]);

  const shimmerStyle = useAnimatedStyle(() => {
    const translateX = -220 + shimmerProgress.value * 740;
    return {
      transform: [{ translateX }, { rotateZ: "14deg" }],
    };
  });

  return (
    <View className={className} style={style}>
      <View
        className="overflow-hidden bg-app-highlight/12 dark:bg-brand-white/15"
        style={{
          width,
          height,
          borderRadius,
        }}
      >
        <Animated.View
          pointerEvents="none"
          className="absolute bottom-0 top-0 w-36 bg-brand-white/75 opacity-75 dark:bg-brand-white/25 dark:opacity-60"
          style={shimmerStyle}
        />
      </View>
    </View>
  );
}

type AppSkeletonTextGroupProps = {
  rows?: number;
  rowHeight?: number;
  gap?: number;
  className?: string;
};

export function AppSkeletonTextGroup({
  rows = 3,
  rowHeight = 12,
  gap = 8,
  className,
}: AppSkeletonTextGroupProps) {
  const items = Array.from({ length: rows });

  return (
    <View className={["gap-2", className ?? ""].filter(Boolean).join(" ")}>
      {items.map((_, index) => (
        <AppSkeletonBlock
          key={`skeleton-row-${index}`}
          height={rowHeight}
          width={index === rows - 1 ? "72%" : "100%"}
          style={{ marginBottom: index === rows - 1 ? 0 : gap - 8 }}
        />
      ))}
    </View>
  );
}

const CHART_SKELETON_VERTICAL_PADDING = 8;
const SKELETON_LINE_VALUES = [
  0.22, 0.34, 0.29, 0.44, 0.39, 0.56, 0.48, 0.62,
  0.54, 0.46, 0.58, 0.69, 0.61, 0.72, 0.64, 0.53,
  0.61, 0.74, 0.68, 0.81, 0.72, 0.63, 0.71, 0.59,
  0.67, 0.79, 0.73, 0.86, 0.77, 0.83, 0.75, 0.88,
] as const;

function buildSkeletonChartPath(width: number, height: number): string {
  if (width <= 0 || height <= 0 || SKELETON_LINE_VALUES.length < 2) {
    return "";
  }

  const plotHeight = Math.max(height - CHART_SKELETON_VERTICAL_PADDING * 2, 1);
  const lastIndex = SKELETON_LINE_VALUES.length - 1;
  let path = "";

  for (let index = 0; index <= lastIndex; index += 1) {
    const x = (index / lastIndex) * width;
    const normalized = SKELETON_LINE_VALUES[index]!;
    const y = CHART_SKELETON_VERTICAL_PADDING + (1 - normalized) * plotHeight;
    path +=
      index === 0
        ? `M ${x.toFixed(2)} ${y.toFixed(2)}`
        : ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }

  return path;
}

type AppChartSkeletonProps = {
  height?: number;
  className?: string;
};

export function AppChartSkeleton({
  height = 170,
  className,
}: AppChartSkeletonProps) {
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const [plotWidth, setPlotWidth] = React.useState(0);
  const shimmerProgress = useSharedValue(0);
  const pulseProgress = useSharedValue(0);

  React.useEffect(() => {
    shimmerProgress.value = 0;
    shimmerProgress.value = withRepeat(
      withTiming(1, {
        duration: 1200,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    pulseProgress.value = 0;
    pulseProgress.value = withRepeat(
      withTiming(1, {
        duration: 950,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );

    return () => {
      cancelAnimation(shimmerProgress);
      cancelAnimation(pulseProgress);
    };
  }, [pulseProgress, shimmerProgress]);

  const handlePlotLayout = React.useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    setPlotWidth((previousWidth) =>
      previousWidth === nextWidth ? previousWidth : nextWidth
    );
  }, []);

  const linePath = React.useMemo(
    () => buildSkeletonChartPath(plotWidth, height),
    [height, plotWidth]
  );

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: 0.45 + pulseProgress.value * 0.55,
  }));

  const shimmerStyle = useAnimatedStyle(() => {
    const translateX = -220 + shimmerProgress.value * 740;
    return {
      transform: [{ translateX }, { rotateZ: "13deg" }],
    };
  });

  const skeletonStrokeColor = isDarkMode
    ? APP_COLORS.brand.white
    : APP_COLORS.brand.purple;

  return (
    <View
      className={[
        "rounded-2xl bg-text-light/5 p-3 dark:bg-brand-white/5",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <View
        onLayout={handlePlotLayout}
        style={{ height }}
        className="relative overflow-hidden"
      >
        {plotWidth > 0 && linePath.length > 0 ? (
          <Animated.View style={pulseStyle}>
            <Svg width={plotWidth} height={height}>
              <Path
                d={linePath}
                fill="none"
                stroke={skeletonStrokeColor}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity={isDarkMode ? 0.24 : 0.2}
              />
            </Svg>
          </Animated.View>
        ) : null}

        <Animated.View
          pointerEvents="none"
          className="absolute -bottom-2 -top-2 w-40 bg-brand-white/60 opacity-40 dark:bg-brand-white/15 dark:opacity-30"
          style={shimmerStyle}
        />
      </View>
    </View>
  );
}

type AppListCardSkeletonProps = {
  className?: string;
};

export function AppListCardSkeleton({ className }: AppListCardSkeletonProps) {
  return (
    <View
      className={[
        "rounded-2xl bg-brand-white/95 p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10",
        className ?? "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <AppSkeletonBlock width="38%" height={18} borderRadius={8} />
          <AppSkeletonBlock
            className="mt-2"
            width="76%"
            height={12}
            borderRadius={7}
          />
          <AppSkeletonBlock
            className="mt-2"
            width="48%"
            height={10}
            borderRadius={6}
          />
        </View>
        <View className="items-end">
          <AppSkeletonBlock width={92} height={18} borderRadius={8} />
          <AppSkeletonBlock
            className="mt-2"
            width={78}
            height={12}
            borderRadius={7}
          />
        </View>
      </View>

      <View className="mt-4 flex-row gap-3">
        <View className="flex-1">
          <AppSkeletonBlock width="38%" height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width="64%"
            height={12}
            borderRadius={7}
          />
        </View>
        <View className="flex-1">
          <AppSkeletonBlock width="36%" height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width="62%"
            height={12}
            borderRadius={7}
          />
        </View>
      </View>
    </View>
  );
}

type AppListScreenSkeletonProps = {
  cardCount?: number;
  className?: string;
  includeSearchBar?: boolean;
};

export function AppListScreenSkeleton({
  cardCount = 3,
  className,
  includeSearchBar = false,
}: AppListScreenSkeletonProps) {
  const cards = Array.from({ length: cardCount });

  return (
    <View className={["gap-3", className ?? ""].filter(Boolean).join(" ")}>
      {includeSearchBar ? (
        <View className="rounded-2xl bg-brand-white/90 p-4 dark:bg-brand-white/10">
          <AppSkeletonBlock width="46%" height={16} borderRadius={8} />
          <AppSkeletonBlock
            className="mt-3"
            width="100%"
            height={40}
            borderRadius={14}
          />
        </View>
      ) : null}

      {cards.map((_, index) => (
        <AppListCardSkeleton key={`list-screen-skeleton-${index}`} />
      ))}
    </View>
  );
}

type AppDetailScreenSkeletonProps = {
  className?: string;
};

export function AppDetailScreenSkeleton({ className }: AppDetailScreenSkeletonProps) {
  return (
    <View className={["gap-4", className ?? ""].filter(Boolean).join(" ")}>
      <View className="rounded-3xl bg-brand-white/95 p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
        <AppSkeletonBlock width="26%" height={12} borderRadius={7} />
        <AppSkeletonBlock
          className="mt-2"
          width="72%"
          height={22}
          borderRadius={10}
        />
        <AppSkeletonBlock
          className="mt-2"
          width="44%"
          height={12}
          borderRadius={7}
        />
        <AppSkeletonBlock
          className="mt-4"
          width="48%"
          height={34}
          borderRadius={12}
        />
      </View>

      <View className="rounded-3xl bg-brand-white/95 p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
        <AppChartSkeleton height={210} />
      </View>

      <AppListCardSkeleton />
    </View>
  );
}

export default AppSkeletonBlock;
