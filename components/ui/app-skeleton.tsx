import React from "react";
import { View, ViewStyle } from "react-native";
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

type AppChartSkeletonProps = {
  height?: number;
  className?: string;
};

export function AppChartSkeleton({
  height = 170,
  className,
}: AppChartSkeletonProps) {
  const shimmerProgress = useSharedValue(0);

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

    return () => {
      cancelAnimation(shimmerProgress);
    };
  }, [shimmerProgress]);

  const shimmerStyle = useAnimatedStyle(() => {
    const translateX = -220 + shimmerProgress.value * 740;
    return {
      transform: [{ translateX }, { rotateZ: "13deg" }],
    };
  });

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
        style={{ height }}
        className="relative justify-between overflow-hidden rounded-xl py-4"
      >
        <View className="h-[1px] w-full bg-app-highlight/10 dark:bg-brand-white/10" />
        <View className="items-center justify-center gap-2 px-4">
          <View className="h-[1px] w-full bg-app-highlight/10 dark:bg-brand-white/10" />
          <View className="h-2.5 w-3/5 rounded-full bg-app-highlight/10 dark:bg-brand-white/10" />
        </View>
        <View className="h-[1px] w-full bg-app-highlight/10 dark:bg-brand-white/10" />

        <Animated.View
          pointerEvents="none"
          className="absolute -bottom-2 -top-2 w-40 bg-brand-white/60 opacity-45 dark:bg-brand-white/15 dark:opacity-35"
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
