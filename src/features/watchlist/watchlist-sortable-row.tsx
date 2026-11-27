import { MaterialCommunityIcons } from "@expo/vector-icons";
import React from "react";
import { TouchableOpacity, View } from "react-native";
import {
  GestureDetector,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  measure,
  useAnimatedStyle,
  withSpring,
  withTiming,
  type AnimatedRef,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  computeDragBounds,
  computePassiveShiftY,
  computeTargetIndex,
} from "@/src/features/watchlist/watchlist-reorder-math";
import { APP_COLORS } from "@/src/theme/colors";

export const WATCHLIST_ROW_GAP = 12;
const DEFAULT_ROW_HEIGHT = 184;
const AUTO_SCROLL_EDGE_ZONE = 84;
const MAX_AUTO_SCROLL_VELOCITY = 12;

type WatchlistSortableRowProps = {
  symbol: string;
  index: number;
  canReorder: boolean;
  isDarkMode: boolean;
  scrollRef: AnimatedRef<Animated.ScrollView>;
  activeIndex: SharedValue<number>;
  targetIndex: SharedValue<number>;
  dragTranslationY: SharedValue<number>;
  dragStartScrollY: SharedValue<number>;
  scrollOffsetY: SharedValue<number>;
  scrollViewTopY: SharedValue<number>;
  viewportHeight: SharedValue<number>;
  autoScrollVelocity: SharedValue<number>;
  rowHeights: SharedValue<number[]>;
  onMeasureHeight: (symbol: string, height: number) => void;
  onDragStartHaptic: () => void;
  onTargetChangeHaptic: () => void;
  onDragActiveChange: (isActive: boolean) => void;
  onCommitReorder: (fromIndex: number, toIndex: number) => void;
  onPress: (symbol: string) => void;
  onLongPress: (symbol: string) => void;
  children: React.ReactNode;
};

const HANDLE_HIT_SLOP = { top: 12, right: 12, bottom: 12, left: 12 } as const;

function WatchlistSortableRowBase({
  symbol,
  index,
  canReorder,
  isDarkMode,
  scrollRef,
  activeIndex,
  targetIndex,
  dragTranslationY,
  dragStartScrollY,
  scrollOffsetY,
  scrollViewTopY,
  viewportHeight,
  autoScrollVelocity,
  rowHeights,
  onMeasureHeight,
  onDragStartHaptic,
  onTargetChangeHaptic,
  onDragActiveChange,
  onCommitReorder,
  onPress,
  onLongPress,
  children,
}: WatchlistSortableRowProps) {
  const panGesture = usePanGesture({
    enabled: canReorder,
    minDistance: 2,
    shouldCancelWhenOutside: false,
    cancelsTouchesInView: true,
    cancelsJSResponder: true,
    hitSlop: HANDLE_HIT_SLOP,
    onActivate: () => {
      "worklet";
      const measured = measure(scrollRef);
      if (measured) {
        scrollViewTopY.value = measured.pageY;
        viewportHeight.value = measured.height;
      }
      activeIndex.value = index;
      targetIndex.value = index;
      dragStartScrollY.value = scrollOffsetY.value;
      dragTranslationY.value = 0;
      autoScrollVelocity.value = 0;
      scheduleOnRN(onDragActiveChange, true);
      scheduleOnRN(onDragStartHaptic);
    },
    onUpdate: (event) => {
      "worklet";
      if (activeIndex.value !== index) {
        return;
      }

      dragTranslationY.value = event.translationY;
      const heights = rowHeights.value;
      const rawDelta =
        event.translationY + (scrollOffsetY.value - dragStartScrollY.value);
      const bounds = computeDragBounds(index, heights, WATCHLIST_ROW_GAP);
      const clampedDelta = Math.max(bounds.minY, Math.min(bounds.maxY, rawDelta));
      const nextTarget = computeTargetIndex(
        index,
        clampedDelta,
        heights,
        WATCHLIST_ROW_GAP
      );

      if (nextTarget !== targetIndex.value) {
        targetIndex.value = nextTarget;
        scheduleOnRN(onTargetChangeHaptic);
      }

      const viewHeight = viewportHeight.value;
      if (viewHeight > AUTO_SCROLL_EDGE_ZONE * 2) {
        const relativeY = event.absoluteY - scrollViewTopY.value;
        if (relativeY < AUTO_SCROLL_EDGE_ZONE) {
          const intensity =
            (AUTO_SCROLL_EDGE_ZONE - relativeY) / AUTO_SCROLL_EDGE_ZONE;
          autoScrollVelocity.value = -Math.min(
            MAX_AUTO_SCROLL_VELOCITY,
            Math.max(0, intensity * MAX_AUTO_SCROLL_VELOCITY)
          );
        } else if (relativeY > viewHeight - AUTO_SCROLL_EDGE_ZONE) {
          const intensity =
            (relativeY - (viewHeight - AUTO_SCROLL_EDGE_ZONE)) /
            AUTO_SCROLL_EDGE_ZONE;
          autoScrollVelocity.value = Math.min(
            MAX_AUTO_SCROLL_VELOCITY,
            Math.max(0, intensity * MAX_AUTO_SCROLL_VELOCITY)
          );
        } else {
          autoScrollVelocity.value = 0;
        }
      } else {
        autoScrollVelocity.value = 0;
      }
    },
    onFinalize: () => {
      "worklet";
      if (activeIndex.value !== index) {
        return;
      }

      autoScrollVelocity.value = 0;
      scheduleOnRN(onDragActiveChange, false);
      const from = activeIndex.value;
      const to = targetIndex.value;

      if (from >= 0 && to >= 0 && from !== to) {
        scheduleOnRN(onCommitReorder, from, to);
        return;
      }

      dragTranslationY.value = withTiming(0, { duration: 140 });
      activeIndex.value = -1;
      targetIndex.value = -1;
    },
  });

  const animatedRowStyle = useAnimatedStyle(() => {
    const active = activeIndex.value;
    const target = targetIndex.value;

    if (active === index) {
      const heights = rowHeights.value;
      const rawDelta =
        dragTranslationY.value + (scrollOffsetY.value - dragStartScrollY.value);
      const bounds = computeDragBounds(index, heights, WATCHLIST_ROW_GAP);
      const clampedDelta = Math.max(bounds.minY, Math.min(bounds.maxY, rawDelta));

      return {
        zIndex: 100,
        elevation: 14,
        opacity: 0.96,
        transform: [
          { translateY: clampedDelta },
          { scale: withSpring(1.015, { damping: 20, stiffness: 260 }) },
        ],
      };
    }

    if (active < 0) {
      return {
        zIndex: 1,
        elevation: 0,
        opacity: 1,
        transform: [{ translateY: 0 }, { scale: 1 }],
      };
    }

    const activeHeight = rowHeights.value[active] ?? DEFAULT_ROW_HEIGHT;
    const activeStride = activeHeight + WATCHLIST_ROW_GAP;
    const shift = computePassiveShiftY(index, active, target, activeStride);

    return {
      zIndex: 1,
      elevation: 0,
      opacity: 1,
      transform: [
        { translateY: withTiming(shift, { duration: 160 }) },
        { scale: 1 },
      ],
    };
  });

  return (
    <Animated.View
      style={animatedRowStyle}
      onLayout={(event) => {
        const measuredHeight = event.nativeEvent.layout.height;
        if (Number.isFinite(measuredHeight) && measuredHeight > 80) {
          onMeasureHeight(symbol, measuredHeight);
        }
      }}
    >
      <View className="relative">
        <TouchableOpacity
          activeOpacity={0.95}
          onPress={() => onPress(symbol)}
          onLongPress={() => onLongPress(symbol)}
          delayLongPress={260}
          className="rounded-2xl bg-brand-white/95 px-3 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10"
        >
          {children}
        </TouchableOpacity>

        {canReorder ? (
          <GestureDetector gesture={panGesture}>
            <View
              hitSlop={HANDLE_HIT_SLOP}
              className="absolute right-3 top-3 z-10 rounded-lg bg-app-highlight/10 px-2.5 py-1.5 dark:bg-brand-white/12"
            >
              <MaterialCommunityIcons
                name="drag-vertical"
                size={18}
                color={
                  isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple
                }
              />
            </View>
          </GestureDetector>
        ) : null}
      </View>
    </Animated.View>
  );
}

export const WatchlistSortableRow = React.memo(WatchlistSortableRowBase);
