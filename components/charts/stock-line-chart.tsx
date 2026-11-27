import React from "react";
import { LayoutChangeEvent, PanResponder, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  interpolateColor,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Line, Path, type PathProps } from "react-native-svg";
import {
  areNumberArraysClose,
  buildMorphCurvedPath,
  buildMorphLinearPath,
  interpolateNumberArray,
  resampleChartYs,
} from "./stock-line-chart-math";

const AnimatedPath = Animated.createAnimatedComponent(Path);

export type StockLineChartPoint = {
  timestamp: number;
  price: number;
};

type StockLineChartProps = {
  points: StockLineChartPoint[];
  secondaryPoints?: StockLineChartPoint[];
  lineColor: string;
  secondaryLineColor?: string;
  gridColor: string;
  emptyLabel?: string;
  height?: number;
  interactive?: boolean;
  curved?: boolean;
  showVerticalGuide?: boolean;
  showHorizontalGuide?: boolean;
  showSelectedSecondaryMarker?: boolean;
  onPointSelected?: (point: StockLineChartPoint | null) => void;
};

const CHART_HORIZONTAL_PADDING = 12;
const CHART_VERTICAL_PADDING = 8;

function clampToFinite(value: number, fallbackValue = 0): number {
  if (!Number.isFinite(value)) {
    return fallbackValue;
  }

  return value;
}

type ChartCoordinate = {
  index: number;
  x: number;
  y: number;
  point: StockLineChartPoint;
};

function buildChartCoordinates(
  points: StockLineChartPoint[],
  width: number,
  height: number,
  minPrice: number,
  maxPrice: number
): ChartCoordinate[] {
  if (points.length === 0 || width <= 0 || height <= 0) {
    return [];
  }

  const range = maxPrice - minPrice;
  const safeRange = range === 0 ? 1 : range;
  const plotHeight = Math.max(height - CHART_VERTICAL_PADDING * 2, 1);

  return points.map((point, index) => {
    const x =
      points.length === 1 ? 0 : (index / (points.length - 1)) * clampToFinite(width);
    const normalizedY = (point.price - minPrice) / safeRange;
    const y = CHART_VERTICAL_PADDING + (1 - normalizedY) * plotHeight;
    return {
      index,
      x: clampToFinite(x),
      y: clampToFinite(y),
      point,
    };
  });
}

function clamp(value: number, minValue: number, maxValue: number): number {
  return Math.min(maxValue, Math.max(minValue, value));
}

function findSelectedPointAtX(
  chartCoordinates: ChartCoordinate[],
  clampedX: number
): { point: StockLineChartPoint; x: number; y: number } | null {
  if (chartCoordinates.length === 0) {
    return null;
  }

  if (chartCoordinates.length === 1) {
    const coordinate = chartCoordinates[0];
    return {
      point: coordinate.point,
      x: clampedX,
      y: coordinate.y,
    };
  }

  let rightIndex = chartCoordinates.findIndex((coordinate) => coordinate.x >= clampedX);
  if (rightIndex === -1) {
    rightIndex = chartCoordinates.length - 1;
  }

  const leftIndex = Math.max(0, rightIndex - 1);
  const left = chartCoordinates[leftIndex];
  const right = chartCoordinates[rightIndex];
  const segmentWidth = right.x - left.x;
  const ratio = segmentWidth <= 0 ? 0 : clamp((clampedX - left.x) / segmentWidth, 0, 1);
  const interpolatedY = left.y + (right.y - left.y) * ratio;
  const nearest =
    Math.abs(clampedX - left.x) <= Math.abs(clampedX - right.x) ? left : right;

  return {
    point: nearest.point,
    x: clampedX,
    y: interpolatedY,
  };
}

export default function StockLineChart({
  points,
  secondaryPoints = [],
  lineColor,
  secondaryLineColor,
  gridColor,
  emptyLabel = "No chart data available",
  height = 170,
  interactive = true,
  curved = false,
  showVerticalGuide = true,
  showHorizontalGuide = true,
  showSelectedSecondaryMarker = false,
  onPointSelected,
}: StockLineChartProps) {
  const [width, setWidth] = React.useState(0);
  const [selectedX, setSelectedX] = React.useState<number | null>(null);
  const lastSelectedXRef = React.useRef<number | null>(null);
  const pendingRelativeXRef = React.useRef<number | null>(null);
  const animationFrameRef = React.useRef<number | null>(null);
  const lastEmittedSelectionRef = React.useRef<{
    point: StockLineChartPoint | null;
    callback: StockLineChartProps["onPointSelected"];
  }>({
    point: null,
    callback: undefined,
  });

  const chartWidthSV = useSharedValue(0);
  const curvedSV = useSharedValue(curved);

  const handleLayout = React.useCallback(
    (event: LayoutChangeEvent) => {
      const nextWidth = event.nativeEvent.layout.width;
      chartWidthSV.value = Math.max(nextWidth - CHART_HORIZONTAL_PADDING * 2, 0);
      setWidth((previousWidth) =>
        previousWidth === nextWidth ? previousWidth : nextWidth
      );
    },
    [chartWidthSV]
  );

  const chartWidth = React.useMemo(
    () => Math.max(width - CHART_HORIZONTAL_PADDING * 2, 0),
    [width]
  );

  const chartValueDomain = React.useMemo(() => {
    const allPrices = [...points, ...secondaryPoints]
      .map((point) => point.price)
      .filter((price) => Number.isFinite(price));

    if (allPrices.length === 0) {
      return { minPrice: 0, maxPrice: 1 };
    }

    return {
      minPrice: Math.min(...allPrices),
      maxPrice: Math.max(...allPrices),
    };
  }, [points, secondaryPoints]);

  const chartCoordinates = React.useMemo(
    () =>
      buildChartCoordinates(
        points,
        chartWidth,
        height,
        chartValueDomain.minPrice,
        chartValueDomain.maxPrice
      ),
    [chartValueDomain.maxPrice, chartValueDomain.minPrice, chartWidth, height, points]
  );

  const secondaryChartCoordinates = React.useMemo(
    () =>
      buildChartCoordinates(
        secondaryPoints,
        chartWidth,
        height,
        chartValueDomain.minPrice,
        chartValueDomain.maxPrice
      ),
    [
      chartValueDomain.maxPrice,
      chartValueDomain.minPrice,
      chartWidth,
      height,
      secondaryPoints,
    ]
  );

  const nextPrimaryYs = React.useMemo(() => {
    if (points.length < 2) {
      return [];
    }
    return resampleChartYs(
      points.map((point) => point.price),
      chartValueDomain.minPrice,
      chartValueDomain.maxPrice,
      height,
      CHART_VERTICAL_PADDING
    );
  }, [chartValueDomain.maxPrice, chartValueDomain.minPrice, height, points]);

  const resolvedSecondaryColor = secondaryLineColor ?? lineColor;
  const nextSecondaryYs = React.useMemo(() => {
    if (secondaryPoints.length < 2) {
      return [];
    }
    return resampleChartYs(
      secondaryPoints.map((point) => point.price),
      chartValueDomain.minPrice,
      chartValueDomain.maxPrice,
      height,
      CHART_VERTICAL_PADDING
    );
  }, [
    chartValueDomain.maxPrice,
    chartValueDomain.minPrice,
    height,
    secondaryPoints,
  ]);

  const primaryFromYs = useSharedValue<number[]>(nextPrimaryYs);
  const primaryToYs = useSharedValue<number[]>(nextPrimaryYs);
  const primaryProgress = useSharedValue(1);
  const primaryFromColor = useSharedValue(lineColor);
  const primaryToColor = useSharedValue(lineColor);
  const lastPrimaryTargetRef = React.useRef<{ ys: number[]; color: string }>({
    ys: nextPrimaryYs,
    color: lineColor,
  });

  const secondaryFromYs = useSharedValue<number[]>(nextSecondaryYs);
  const secondaryToYs = useSharedValue<number[]>(nextSecondaryYs);
  const secondaryProgress = useSharedValue(1);
  const secondaryFromColor = useSharedValue(resolvedSecondaryColor);
  const secondaryToColor = useSharedValue(resolvedSecondaryColor);
  const lastSecondaryTargetRef = React.useRef<{ ys: number[]; color: string }>({
    ys: nextSecondaryYs,
    color: resolvedSecondaryColor,
  });

  React.useLayoutEffect(() => {
    chartWidthSV.value = chartWidth;
  }, [chartWidth, chartWidthSV]);

  React.useLayoutEffect(() => {
    curvedSV.value = curved;
  }, [curved, curvedSV]);

  React.useLayoutEffect(() => {
    if (nextPrimaryYs.length < 2) {
      cancelAnimation(primaryProgress);
      lastPrimaryTargetRef.current = { ys: [], color: lineColor };
      primaryFromYs.value = [];
      primaryToYs.value = [];
      primaryProgress.value = 1;
      primaryFromColor.value = lineColor;
      primaryToColor.value = lineColor;
      return;
    }

    const prevTarget = lastPrimaryTargetRef.current;
    if (
      areNumberArraysClose(prevTarget.ys, nextPrimaryYs) &&
      prevTarget.color === lineColor
    ) {
      return;
    }

    lastPrimaryTargetRef.current = { ys: nextPrimaryYs, color: lineColor };

    if (primaryToYs.value.length === nextPrimaryYs.length) {
      const currentSnapshot = interpolateNumberArray(
        primaryFromYs.value,
        primaryToYs.value,
        primaryProgress.value
      );
      cancelAnimation(primaryProgress);
      primaryFromYs.value = currentSnapshot;
      primaryToYs.value = nextPrimaryYs;
      primaryFromColor.value = primaryToColor.value;
      primaryToColor.value = lineColor;
      primaryProgress.value = 0;
      primaryProgress.value = withTiming(1, {
        duration: 300,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      cancelAnimation(primaryProgress);
      primaryFromYs.value = nextPrimaryYs;
      primaryToYs.value = nextPrimaryYs;
      primaryFromColor.value = lineColor;
      primaryToColor.value = lineColor;
      primaryProgress.value = 1;
    }
  }, [
    lineColor,
    nextPrimaryYs,
    primaryFromColor,
    primaryFromYs,
    primaryProgress,
    primaryToColor,
    primaryToYs,
  ]);

  React.useLayoutEffect(() => {
    if (nextSecondaryYs.length < 2) {
      cancelAnimation(secondaryProgress);
      lastSecondaryTargetRef.current = { ys: [], color: resolvedSecondaryColor };
      secondaryFromYs.value = [];
      secondaryToYs.value = [];
      secondaryProgress.value = 1;
      secondaryFromColor.value = resolvedSecondaryColor;
      secondaryToColor.value = resolvedSecondaryColor;
      return;
    }

    const prevTarget = lastSecondaryTargetRef.current;
    if (
      areNumberArraysClose(prevTarget.ys, nextSecondaryYs) &&
      prevTarget.color === resolvedSecondaryColor
    ) {
      return;
    }

    lastSecondaryTargetRef.current = {
      ys: nextSecondaryYs,
      color: resolvedSecondaryColor,
    };

    if (secondaryToYs.value.length === nextSecondaryYs.length) {
      const currentSnapshot = interpolateNumberArray(
        secondaryFromYs.value,
        secondaryToYs.value,
        secondaryProgress.value
      );
      cancelAnimation(secondaryProgress);
      secondaryFromYs.value = currentSnapshot;
      secondaryToYs.value = nextSecondaryYs;
      secondaryFromColor.value = secondaryToColor.value;
      secondaryToColor.value = resolvedSecondaryColor;
      secondaryProgress.value = 0;
      secondaryProgress.value = withTiming(1, {
        duration: 300,
        easing: Easing.out(Easing.cubic),
      });
    } else {
      cancelAnimation(secondaryProgress);
      secondaryFromYs.value = nextSecondaryYs;
      secondaryToYs.value = nextSecondaryYs;
      secondaryFromColor.value = resolvedSecondaryColor;
      secondaryToColor.value = resolvedSecondaryColor;
      secondaryProgress.value = 1;
    }
  }, [
    nextSecondaryYs,
    resolvedSecondaryColor,
    secondaryFromColor,
    secondaryFromYs,
    secondaryProgress,
    secondaryToColor,
    secondaryToYs,
  ]);

  const primaryAnimatedProps = useAnimatedProps<Partial<PathProps>>(() => {
    const d = curvedSV.value
      ? buildMorphCurvedPath(
          primaryFromYs.value,
          primaryToYs.value,
          primaryProgress.value,
          chartWidthSV.value
        )
      : buildMorphLinearPath(
          primaryFromYs.value,
          primaryToYs.value,
          primaryProgress.value,
          chartWidthSV.value
        );

    const fromC = primaryFromColor.value;
    const toC = primaryToColor.value;
    const stroke =
      fromC && toC && fromC !== toC
        ? interpolateColor(primaryProgress.value, [0, 1], [fromC, toC])
        : toC;

    return {
      d,
      stroke,
    };
  });

  const secondaryAnimatedProps = useAnimatedProps<Partial<PathProps>>(() => {
    const d = curvedSV.value
      ? buildMorphCurvedPath(
          secondaryFromYs.value,
          secondaryToYs.value,
          secondaryProgress.value,
          chartWidthSV.value
        )
      : buildMorphLinearPath(
          secondaryFromYs.value,
          secondaryToYs.value,
          secondaryProgress.value,
          chartWidthSV.value
        );

    const fromC = secondaryFromColor.value;
    const toC = secondaryToColor.value;
    const stroke =
      fromC && toC && fromC !== toC
        ? interpolateColor(secondaryProgress.value, [0, 1], [fromC, toC])
        : toC;

    return {
      d,
      stroke,
    };
  });

  const selectedPoint = React.useMemo(() => {
    if (selectedX === null || chartCoordinates.length === 0) {
      return null;
    }

    const clampedX = clampToFinite(clamp(selectedX, 0, chartWidth));
    return findSelectedPointAtX(chartCoordinates, clampedX);
  }, [chartCoordinates, chartWidth, selectedX]);

  const selectedSecondaryPoint = React.useMemo(() => {
    if (selectedX === null || secondaryChartCoordinates.length === 0) {
      return null;
    }

    const clampedX = clampToFinite(clamp(selectedX, 0, chartWidth));
    return findSelectedPointAtX(secondaryChartCoordinates, clampedX);
  }, [chartWidth, secondaryChartCoordinates, selectedX]);

  const setSelectedXIfChanged = React.useCallback(
    (nextX: number | null) => {
      setSelectedX((previousX) => {
        if (nextX === null) {
          if (previousX === null) {
            return previousX;
          }

          lastSelectedXRef.current = null;
          return null;
        }

        if (!Number.isFinite(nextX) || chartWidth <= 0) {
          return previousX;
        }

        const normalizedX = clamp(nextX, 0, chartWidth);
        const lastSelectedX = lastSelectedXRef.current;
        if (
          previousX !== null &&
          lastSelectedX !== null &&
          Math.abs(normalizedX - lastSelectedX) < 0.25
        ) {
          return previousX;
        }

        if (previousX !== null && Math.abs(normalizedX - previousX) < 0.25) {
          return previousX;
        }

        lastSelectedXRef.current = normalizedX;
        return normalizedX;
      });
    },
    [chartWidth]
  );

  const flushPendingSelection = React.useCallback(() => {
    const relativeX = pendingRelativeXRef.current;
    if (
      relativeX === null ||
      chartCoordinates.length < 2 ||
      chartWidth <= 0 ||
      !Number.isFinite(relativeX)
    ) {
      setSelectedXIfChanged(null);
      return;
    }

    setSelectedXIfChanged(relativeX);
  }, [chartCoordinates.length, chartWidth, setSelectedXIfChanged]);

  const scheduleSelectionFromRelativeX = React.useCallback(
    (relativeX: number) => {
      pendingRelativeXRef.current = relativeX;
      if (animationFrameRef.current !== null) {
        return;
      }

      animationFrameRef.current = requestAnimationFrame(() => {
        animationFrameRef.current = null;
        flushPendingSelection();
      });
    },
    [flushPendingSelection]
  );

  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => {
          scheduleSelectionFromRelativeX(event.nativeEvent.locationX);
        },
        onPanResponderMove: (event) => {
          scheduleSelectionFromRelativeX(event.nativeEvent.locationX);
        },
        onPanResponderRelease: (event) => {
          scheduleSelectionFromRelativeX(event.nativeEvent.locationX);
        },
        onPanResponderTerminate: (event) => {
          scheduleSelectionFromRelativeX(event.nativeEvent.locationX);
        },
      }),
    [scheduleSelectionFromRelativeX]
  );

  React.useEffect(
    () => () => {
      if (animationFrameRef.current !== null) {
        cancelAnimationFrame(animationFrameRef.current);
      }
    },
    []
  );

  React.useEffect(() => {
    if (!interactive) {
      setSelectedXIfChanged(null);
      return;
    }

    if (chartCoordinates.length < 2 || chartWidth <= 0) {
      setSelectedXIfChanged(null);
      return;
    }

    setSelectedX((previousValue) => {
      if (previousValue === null) {
        return previousValue;
      }

      const normalizedX = clamp(previousValue, 0, chartWidth);
      if (normalizedX === previousValue) {
        return previousValue;
      }

      lastSelectedXRef.current = normalizedX;
      return normalizedX;
    });
  }, [chartCoordinates.length, chartWidth, interactive, setSelectedXIfChanged]);

  React.useEffect(() => {
    if (!onPointSelected) {
      return;
    }

    const nextPoint = selectedPoint?.point ?? null;
    const { point: previousPoint, callback: previousCallback } =
      lastEmittedSelectionRef.current;
    const isSamePoint =
      previousPoint === nextPoint ||
      (previousPoint !== null &&
        nextPoint !== null &&
        previousPoint.timestamp === nextPoint.timestamp &&
        previousPoint.price === nextPoint.price) ||
      (previousPoint === null && nextPoint === null);

    if (isSamePoint && previousCallback === onPointSelected) {
      return;
    }

    lastEmittedSelectionRef.current = {
      point: nextPoint,
      callback: onPointSelected,
    };
    onPointSelected(nextPoint);
  }, [onPointSelected, selectedPoint]);

  const hasEnoughPoints = points.length >= 2;

  return (
    <View className="w-full" onLayout={handleLayout}>
      {!hasEnoughPoints || chartWidth <= 0 ? (
        <View
          style={{ height }}
          className="items-center justify-center rounded-2xl bg-text-light/5 dark:bg-brand-white/5"
        >
          {hasEnoughPoints && chartWidth <= 0 ? null : (
            <Text className="text-sm font-semibold text-app-text dark:text-app-textDark">
              {emptyLabel}
            </Text>
          )}
        </View>
      ) : (
        <View className="rounded-2xl bg-text-light/5 p-3 dark:bg-brand-white/5">
          <View
            style={{ width: chartWidth, height }}
            className="relative"
          >
            <Svg width={chartWidth} height={height}>
              {secondaryPoints.length >= 2 && secondaryLineColor ? (
                <AnimatedPath
                  animatedProps={secondaryAnimatedProps}
                  fill="none"
                  strokeWidth={2.4}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  strokeOpacity={0.95}
                />
              ) : null}
              <AnimatedPath
                animatedProps={primaryAnimatedProps}
                fill="none"
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {interactive && selectedPoint ? (
                <>
                  {showVerticalGuide ? (
                    <Line
                      x1={String(selectedPoint.x)}
                      y1="0"
                      x2={String(selectedPoint.x)}
                      y2={String(height)}
                      stroke={gridColor}
                      strokeWidth="1"
                    />
                  ) : null}
                  {showHorizontalGuide ? (
                    <Line
                      x1="0"
                      y1={String(selectedPoint.y)}
                      x2={String(chartWidth)}
                      y2={String(selectedPoint.y)}
                      stroke={gridColor}
                      strokeWidth="1"
                    />
                  ) : null}
                  <Circle
                    cx={String(selectedPoint.x)}
                    cy={String(selectedPoint.y)}
                    r="4"
                    fill={lineColor}
                  />
                  {showSelectedSecondaryMarker &&
                  selectedSecondaryPoint &&
                  secondaryLineColor ? (
                    <Circle
                      cx={String(selectedSecondaryPoint.x)}
                      cy={String(selectedSecondaryPoint.y)}
                      r="4"
                      fill={secondaryLineColor}
                    />
                  ) : null}
                </>
              ) : null}
            </Svg>

            {interactive ? (
              <View
                {...panResponder.panHandlers}
                className="absolute inset-0"
              />
            ) : null}
          </View>
        </View>
      )}
    </View>
  );
}
