import StockLineChart from "@/components/charts/stock-line-chart";
import {
  AppChartSkeleton,
  AppDetailScreenSkeleton,
} from "@/components/ui/app-skeleton";
import {
  formatSignedPercentage,
} from "@/src/features/home/home-formatters";
import {
  getCachedMarketIndexDetail,
  getLatestMarketIndexDetail,
  getMarketIndexDefinitionByCode,
  getMarketIndexDefinitions,
  MarketIndexDefinition,
  MarketIndexDetailSnapshot,
} from "@/src/features/market/market-data";
import {
  areStockChartSeriesEqual,
  getCachedStockChartSeries,
  getLatestStockChartSeries,
  getMemoryCachedStockChartSeries,
  getStockChartSeriesFallback,
  StockChartPoint,
  StockChartRange,
  StockChartSeries,
} from "@/src/features/trade/stock-chart-data";
import { APP_COLORS } from "@/src/theme/colors";
import { useLocalSearchParams } from "expo-router";
import { useGuardedRouter } from "@/src/lib/navigation";
import { useColorScheme } from "nativewind";
import React from "react";
import {
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import AppSafeAreaView from "@/components/ui/app-safe-area-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  BottomSheetBackdrop,
  BottomSheetFlatList,
  BottomSheetModal,
} from "@/components/ui/app-bottom-sheet-modal";
import { MaterialCommunityIcons } from "@expo/vector-icons";

const MARKET_DETAIL_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const CHART_RANGE_OPTIONS: StockChartRange[] = [
  "1D",
  "1M",
  "6M",
  "YTD",
  "1Y",
  "3Y",
  "5Y",
];
const ALL_DEFINITIONS = getMarketIndexDefinitions();

function getValueToneClassName(value: number): string {
  if (value > 0) {
    return "text-success-green";
  }

  if (value < 0) {
    return "text-brand-red";
  }

  return "text-app-text dark:text-app-textDark";
}

function formatPoints(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  return value.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCompactMetric(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }

  if (value >= 1_000_000_000_000) {
    return `${(value / 1_000_000_000_000).toFixed(1)}T`;
  }

  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1)}B`;
  }

  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }

  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }

  return Math.round(value).toLocaleString("en-PK");
}

function formatPointTimestamp(timestamp: number, range: StockChartRange): string {
  const pointDate = new Date(timestamp);

  if (range === "1D") {
    return pointDate.toLocaleTimeString("en-PK", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  return pointDate.toLocaleDateString("en-PK", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function formatUpdatedAt(value: string | null): string {
  if (!value) {
    return "--";
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return "--";
  }

  return parsed.toLocaleString("en-PK", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function clamp(value: number, minValue: number, maxValue: number): number {
  return Math.min(maxValue, Math.max(minValue, value));
}

function isUsableMarketIndexDetail(
  detailSnapshot: MarketIndexDetailSnapshot | null
): boolean {
  return Boolean(
    detailSnapshot &&
      detailSnapshot.snapshot.asOf !== null &&
      Number.isFinite(detailSnapshot.snapshot.latestPrice) &&
      detailSnapshot.snapshot.latestPrice > 0
  );
}

function getRangeMarkerPositionPct(
  lowValue: number,
  highValue: number,
  currentValue: number
): number {
  if (!Number.isFinite(lowValue) || !Number.isFinite(highValue) || highValue <= lowValue) {
    return 50;
  }

  const ratio = (currentValue - lowValue) / (highValue - lowValue);
  return clamp(ratio * 100, 0, 100);
}

function ChartRangeChip({
  label,
  selected,
  onPress,
}: {
  label: StockChartRange;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.88}
      onPress={onPress}
      className={[
        "rounded-xl border px-3 py-2",
        selected
          ? "border-app-highlight bg-app-highlight dark:border-app-highlightDark dark:bg-app-highlightDark"
          : "border-app-highlight bg-button-neutral dark:border-app-highlightDark dark:bg-transparent",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Text
        className={[
          "text-xs font-bold uppercase tracking-wide",
          selected
            ? "text-brand-white dark:text-brand-purple"
            : "text-app-highlight dark:text-app-highlightDark",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function RangeBar({
  lowValue,
  highValue,
  currentValue,
  markerToneClassName,
}: {
  lowValue: number;
  highValue: number;
  currentValue: number;
  markerToneClassName: string;
}) {
  const markerPositionPct = getRangeMarkerPositionPct(
    lowValue,
    highValue,
    currentValue
  );

  return (
    <View className="mt-2">
      <View className="relative h-5 justify-center">
        <View className="h-1 rounded-full bg-app-highlight/30 dark:bg-brand-white/30" />
        <View
          className={[
            "absolute h-4 w-4 rounded-full border border-brand-white",
            markerToneClassName,
          ]
            .filter(Boolean)
            .join(" ")}
          style={{
            left: `${markerPositionPct}%`,
            marginLeft: -8,
          }}
        />
      </View>
    </View>
  );
}

export default function MarketIndexScreen() {
  const router = useGuardedRouter();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const searchParams = useLocalSearchParams<{ code?: string | string[] }>();
  const normalizedCode = React.useMemo(() => {
    const rawCode = Array.isArray(searchParams.code)
      ? searchParams.code[0]
      : searchParams.code;
    return (rawCode ?? "KSE100").trim().toUpperCase();
  }, [searchParams.code]);
  const indexDefinition = React.useMemo(
    () => getMarketIndexDefinitionByCode(normalizedCode),
    [normalizedCode]
  );

  const [detail, setDetail] = React.useState<MarketIndexDetailSnapshot | null>(null);
  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const indexSheetRef = React.useRef<BottomSheetModal>(null);
  const indexSheetSnapPoints = React.useMemo(() => ["50%", "80%"], []);
  const [chartRange, setChartRange] = React.useState<StockChartRange>("1D");
  const [chartSeries, setChartSeries] = React.useState<StockChartSeries>(() =>
    getStockChartSeriesFallback("1D")
  );
  const [isChartLoading, setIsChartLoading] = React.useState(true);
  const [selectedChartPoint, setSelectedChartPoint] =
    React.useState<StockChartPoint | null>(null);
  const detailRequestIdRef = React.useRef(0);
  const chartRequestIdRef = React.useRef(0);
  const displayedChartCodeRef = React.useRef<string>("");
  const activeDetail = React.useMemo(
    () =>
      detail && detail.snapshot.code.trim().toUpperCase() === normalizedCode
        ? detail
        : null,
    [detail, normalizedCode]
  );

  const refreshIndexDetail = React.useCallback(
    async (options?: {
      showLoader?: boolean;
      forceLive?: boolean;
      preferCachedFirst?: boolean;
    }) => {
      const showLoader = options?.showLoader ?? false;
      const forceLive = options?.forceLive ?? false;
      const preferCachedFirst = options?.preferCachedFirst ?? true;
      const requestId = detailRequestIdRef.current + 1;
      detailRequestIdRef.current = requestId;

      if (showLoader) {
        setIsInitialLoading(true);
      }

      try {
        if (normalizedCode.length === 0) {
          if (requestId === detailRequestIdRef.current) {
            setDetail(null);
          }
          return;
        }

        if (preferCachedFirst) {
          const cachedDetail = await getCachedMarketIndexDetail(normalizedCode);
          if (requestId !== detailRequestIdRef.current) {
            return;
          }

          const hasUsableCachedDetail = isUsableMarketIndexDetail(cachedDetail);
          if (hasUsableCachedDetail && cachedDetail) {
            setDetail(cachedDetail);
            if (showLoader) {
              setIsInitialLoading(false);
            }
          }
        }

        const latestDetail = await getLatestMarketIndexDetail(normalizedCode, {
          forceLive,
        });

        if (requestId !== detailRequestIdRef.current) {
          return;
        }

        if (latestDetail) {
          setDetail(latestDetail);
        }
      } finally {
        if (showLoader && requestId === detailRequestIdRef.current) {
          setIsInitialLoading(false);
        }
      }
    },
    [normalizedCode]
  );

  const refreshChartSeries = React.useCallback(
    async (
      targetRange: StockChartRange,
      options?: {
        showLoader?: boolean;
        forceLive?: boolean;
        preferCachedFirst?: boolean;
      }
    ) => {
      const showLoader = options?.showLoader ?? false;
      const forceLive = options?.forceLive ?? false;
      const preferCachedFirst = options?.preferCachedFirst ?? true;
      const requestId = chartRequestIdRef.current + 1;
      chartRequestIdRef.current = requestId;

      if (normalizedCode.length === 0) {
        displayedChartCodeRef.current = "";
        setChartSeries(getStockChartSeriesFallback(targetRange));
        setIsChartLoading(false);
        return;
      }

      const memSeries = preferCachedFirst
        ? getMemoryCachedStockChartSeries(normalizedCode, targetRange)
        : null;
      const hasMemSeries = Boolean(memSeries && memSeries.points.length >= 2);
      if (memSeries && hasMemSeries) {
        displayedChartCodeRef.current = normalizedCode;
        setChartSeries((previousSeries) =>
          areStockChartSeriesEqual(previousSeries, memSeries)
            ? previousSeries
            : memSeries
        );
        setIsChartLoading(false);
      } else if (showLoader && displayedChartCodeRef.current !== normalizedCode) {
        setIsChartLoading(true);
      }

      try {
        let hasUsableCachedSeries = hasMemSeries;
        if (!hasMemSeries && preferCachedFirst) {
          const cachedSeries = await getCachedStockChartSeries(
            normalizedCode,
            targetRange
          );
          if (requestId !== chartRequestIdRef.current) {
            return;
          }

          hasUsableCachedSeries = cachedSeries.points.length >= 2;
          if (hasUsableCachedSeries) {
            displayedChartCodeRef.current = normalizedCode;
            setChartSeries((previousSeries) =>
              areStockChartSeriesEqual(previousSeries, cachedSeries)
                ? previousSeries
                : cachedSeries
            );
            if (showLoader) {
              setIsChartLoading(false);
            }
          }
        }

        const latestSeries = await getLatestStockChartSeries(
          normalizedCode,
          targetRange,
          { forceLive }
        );

        if (requestId !== chartRequestIdRef.current) {
          return;
        }

        if (latestSeries.points.length >= 2) {
          displayedChartCodeRef.current = normalizedCode;
          setChartSeries((previousSeries) =>
            areStockChartSeriesEqual(previousSeries, latestSeries)
              ? previousSeries
              : latestSeries
          );
        } else if (
          !hasUsableCachedSeries &&
          displayedChartCodeRef.current !== normalizedCode
        ) {
          displayedChartCodeRef.current = "";
          setChartSeries(getStockChartSeriesFallback(targetRange));
        }
      } finally {
        if (showLoader && requestId === chartRequestIdRef.current) {
          setIsChartLoading(false);
        }
      }
    },
    [normalizedCode]
  );

  React.useEffect(() => {
    setDetail(null);
    setSelectedChartPoint(null);
    void refreshIndexDetail({
      showLoader: true,
      forceLive: false,
      preferCachedFirst: true,
    });
  }, [normalizedCode, refreshIndexDetail]);

  React.useEffect(() => {
    setSelectedChartPoint(null);
    void refreshChartSeries(chartRange, {
      showLoader: true,
      forceLive: false,
      preferCachedFirst: true,
    });
  }, [chartRange, normalizedCode, refreshChartSeries]);

  React.useEffect(() => {
    const intervalId = setInterval(() => {
      void Promise.allSettled([
        refreshIndexDetail({
          showLoader: false,
          forceLive: false,
          preferCachedFirst: false,
        }),
        refreshChartSeries(chartRange, {
          showLoader: false,
          forceLive: false,
          preferCachedFirst: false,
        }),
      ]);
    }, MARKET_DETAIL_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [chartRange, normalizedCode, refreshChartSeries, refreshIndexDetail]);

  const openIndexSheet = React.useCallback(() => {
    indexSheetRef.current?.present();
  }, []);

  const handleSwitchIndex = React.useCallback(
    (code: string) => {
      indexSheetRef.current?.dismiss();
      if (code.trim().toUpperCase() !== normalizedCode) {
        displayedChartCodeRef.current = "";
        setDetail(null);
        setIsInitialLoading(true);
        setSelectedChartPoint(null);
        setChartSeries(getStockChartSeriesFallback(chartRange));
        setIsChartLoading(true);
      }
      router.setParams({ code });
    },
    [chartRange, normalizedCode, router],
  );

  const indexSheetBackdrop = React.useCallback(
    (props: React.ComponentProps<typeof BottomSheetBackdrop>) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        pressBehavior="close"
      />
    ),
    [],
  );

  const handlePullToRefresh = React.useCallback(async () => {
    setIsRefreshing(true);
    try {
      await Promise.all([
        refreshIndexDetail({
          showLoader: false,
          forceLive: true,
          preferCachedFirst: false,
        }),
        refreshChartSeries(chartRange, {
          showLoader: false,
          forceLive: true,
          preferCachedFirst: false,
        }),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  }, [chartRange, refreshChartSeries, refreshIndexDetail]);

  const chartToneValue = React.useMemo(() => {
    if (chartSeries.points.length < 2) {
      return 0;
    }

    const firstPrice = chartSeries.points[0].price;
    const lastPrice = chartSeries.points[chartSeries.points.length - 1].price;
    if (chartRange === "1D" && activeDetail && activeDetail.lastDayClose > 0) {
      return lastPrice - activeDetail.lastDayClose;
    }
    return lastPrice - firstPrice;
  }, [activeDetail, chartRange, chartSeries.points]);

  const chartLineColor = React.useMemo(() => {
    if (chartToneValue > 0) {
      return APP_COLORS.success.green;
    }

    if (chartToneValue < 0) {
      return APP_COLORS.brand.red;
    }

    return isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple;
  }, [chartToneValue, isDarkMode]);
  const chartGridColor = isDarkMode
    ? APP_COLORS.text.placeholderDark
    : APP_COLORS.text.placeholderLight;

  const chartFirstPoint = chartSeries.points[0] ?? null;
  const chartLastPoint = chartSeries.points[chartSeries.points.length - 1] ?? null;
  const displayLatestPrice = React.useMemo(() => {
    if (!activeDetail) {
      return chartLastPoint?.price ?? 0;
    }

    if (
      chartRange === "1D" &&
      chartLastPoint &&
      Number.isFinite(chartLastPoint.price) &&
      chartLastPoint.price > 0
    ) {
      return chartLastPoint.price;
    }

    return activeDetail.snapshot.latestPrice;
  }, [activeDetail, chartLastPoint, chartRange]);
  const displayReferenceClose = React.useMemo(() => {
    if (!activeDetail) {
      return 0;
    }

    if (Number.isFinite(activeDetail.lastDayClose) && activeDetail.lastDayClose > 0) {
      return activeDetail.lastDayClose;
    }

    const inferredPreviousClose =
      activeDetail.snapshot.latestPrice - activeDetail.snapshot.change;
    return Number.isFinite(inferredPreviousClose) && inferredPreviousClose > 0
      ? inferredPreviousClose
      : 0;
  }, [activeDetail]);
  const displayChange = React.useMemo(
    () => displayLatestPrice - displayReferenceClose,
    [displayLatestPrice, displayReferenceClose]
  );
  const displayChangePct = React.useMemo(() => {
    if (displayReferenceClose <= 0) {
      return activeDetail?.snapshot.changePct ?? 0;
    }
    return (displayChange / displayReferenceClose) * 100;
  }, [activeDetail?.snapshot.changePct, displayChange, displayReferenceClose]);
  const titleText =
    (activeDetail?.snapshot.name ?? indexDefinition?.name ?? normalizedCode) ||
    "Market Index";
  const detailDisplayCode =
    activeDetail?.snapshot.displayCode ?? indexDefinition?.displayCode ?? normalizedCode;
  const handleChartPointSelected = React.useCallback(
    (point: StockChartPoint | null) => {
      setSelectedChartPoint((previousPoint) => {
        if (previousPoint === point) {
          return previousPoint;
        }

        if (
          previousPoint &&
          point &&
          previousPoint.timestamp === point.timestamp &&
          previousPoint.price === point.price
        ) {
          return previousPoint;
        }

        return point;
      });
    },
    []
  );
  const handleOpenConstituents = React.useCallback(() => {
    if (normalizedCode.length === 0) {
      return;
    }

    router.push({
      pathname: "/market-index-stocks",
      params: {
        code: normalizedCode,
      },
    });
  }, [normalizedCode, router]);

  return (
    <AppSafeAreaView
      edges={["top", "left", "right"]}
      className="flex-1 bg-app-bg dark:bg-app-bgDark"
    >
      <ScrollView
        className="flex-1"
        contentContainerStyle={{
          paddingTop: 14,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 32,
        }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handlePullToRefresh}
            tintColor={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
            colors={[isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple]}
            progressBackgroundColor={
              isDarkMode ? APP_COLORS.brand.purple : APP_COLORS.brand.white
            }
          />
        }
      >
        <View className="gap-5">
            <View className="flex-row items-center justify-between">
              <View className="w-14" />

              <Text className="max-w-[52%] text-center text-2xl font-extrabold text-app-text dark:text-app-textDark">
                {titleText}
              </Text>

              <TouchableOpacity
                activeOpacity={0.7}
                onPress={openIndexSheet}
                className="flex-row items-center gap-0.5"
              >
                <Text className="text-xs font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  {normalizedCode}
                </Text>
                <MaterialCommunityIcons
                  name="chevron-down"
                  size={14}
                  color={
                    isDarkMode
                      ? APP_COLORS.brand.white
                      : APP_COLORS.brand.purple
                  }
                />
              </TouchableOpacity>
            </View>

          {isInitialLoading && !activeDetail ? (
            <View
              style={{
                minHeight: Math.max(windowHeight - insets.bottom - 120, 560),
              }}
            >
              <AppDetailScreenSkeleton />
            </View>
          ) : !activeDetail ? (
            <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
              <Text className="text-lg font-bold text-app-text dark:text-app-textDark">
                Index not found
              </Text>
              <Text className="mt-2 text-sm font-semibold text-app-text dark:text-app-textDark">
                Could not load details for this market index.
              </Text>
            </View>
          ) : (
            <>
              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <View className="flex-row items-center justify-between gap-3">
                  <Text className="text-xs font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                    {activeDetail.snapshot.displayCode}
                  </Text>
                </View>
                <Text className="mt-2 text-4xl font-extrabold text-app-text dark:text-app-textDark">
                  {formatPoints(displayLatestPrice)}
                </Text>
                <Text
                  className={[
                    "mt-1 text-xl font-extrabold",
                    getValueToneClassName(displayChange),
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {`${displayChange > 0 ? "+" : ""}${formatPoints(
                    displayChange
                  )} (${formatSignedPercentage(displayChangePct)})`}
                </Text>
                <Text className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark">
                  {formatUpdatedAt(activeDetail.snapshot.asOf)}
                </Text>
              </View>

              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <Text className="text-sm font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  Performance
                </Text>

                <View className="mt-3 flex-row flex-wrap gap-2">
                  {CHART_RANGE_OPTIONS.map((rangeOption) => (
                    <ChartRangeChip
                      key={rangeOption}
                      label={rangeOption}
                      selected={chartRange === rangeOption}
                      onPress={() => setChartRange(rangeOption)}
                    />
                  ))}
                </View>

                {selectedChartPoint ? (
                  <View className="mt-3 rounded-2xl bg-brand-white/70 px-3 py-2 dark:bg-brand-white/5">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                        Selected Point
                      </Text>
                      <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                        {formatPoints(selectedChartPoint.price)}
                      </Text>
                    </View>
                    <Text className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark">
                      {formatPointTimestamp(selectedChartPoint.timestamp, chartRange)}
                    </Text>
                  </View>
                ) : null}

                <View className="mt-4">
                  {isChartLoading ? (
                    <AppChartSkeleton />
                  ) : (
                    <StockLineChart
                      points={chartSeries.points}
                      lineColor={chartLineColor}
                      gridColor={chartGridColor}
                      emptyLabel="No chart data for this range"
                      onPointSelected={handleChartPointSelected}
                    />
                  )}
                </View>

                {chartFirstPoint && chartLastPoint ? (
                  <View className="mt-3 gap-1">
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                        Start
                      </Text>
                      <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                        {formatPoints(chartFirstPoint.price)}
                      </Text>
                    </View>
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                        Latest
                      </Text>
                      <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                        {formatPoints(chartLastPoint.price)}
                      </Text>
                    </View>
                    <View className="flex-row items-center justify-between">
                      <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                        Change
                      </Text>
                      <Text
                        className={[
                          "text-sm font-bold",
                          getValueToneClassName(chartToneValue),
                        ]
                          .filter(Boolean)
                          .join(" ")}
                      >
                        {formatSignedPercentage(
                          chartFirstPoint.price === 0
                            ? 0
                            : (chartToneValue / chartFirstPoint.price) * 100
                        )}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>

              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <Text className="text-sm font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  Index Stats
                </Text>

                <View className="mt-3 flex-row flex-wrap">
                  <View className="w-1/2 py-1 pr-2">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Volume
                    </Text>
                    <Text className="mt-1 text-lg font-extrabold text-app-text dark:text-app-textDark">
                      {formatCompactMetric(activeDetail.volume)}
                    </Text>
                  </View>
                  <View className="w-1/2 py-1 pl-2">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Value Traded
                    </Text>
                    <Text className="mt-1 text-lg font-extrabold text-app-text dark:text-app-textDark">
                      {formatCompactMetric(activeDetail.valueTraded)}
                    </Text>
                  </View>
                  <View className="w-1/2 py-1 pr-2">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Open
                    </Text>
                    <Text className="mt-1 text-lg font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.openPrice)}
                    </Text>
                  </View>
                  <View className="w-1/2 py-1 pl-2">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Last Day
                    </Text>
                    <Text className="mt-1 text-lg font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.lastDayClose)}
                    </Text>
                  </View>
                </View>
              </View>

              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <Text className="text-sm font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  Day&apos;s Range
                </Text>
                <View className="mt-3 flex-row items-center justify-between">
                  <View>
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Day Low
                    </Text>
                    <Text className="mt-1 text-xl font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.dayLow)}
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      Day High
                    </Text>
                    <Text className="mt-1 text-xl font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.dayHigh)}
                    </Text>
                  </View>
                </View>
                <RangeBar
                  lowValue={activeDetail.dayLow}
                  highValue={activeDetail.dayHigh}
                  currentValue={displayLatestPrice}
                  markerToneClassName="bg-success-green"
                />
                <Text className="mt-2 text-xs font-semibold text-app-text dark:text-app-textDark">
                  Current: {formatPoints(displayLatestPrice)}
                </Text>
              </View>

              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <Text className="text-sm font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  52-Week Range
                </Text>
                <View className="mt-3 flex-row items-center justify-between">
                  <View>
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      52-Week Low
                    </Text>
                    <Text className="mt-1 text-xl font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.week52Low)}
                    </Text>
                  </View>
                  <View className="items-end">
                    <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
                      52-Week High
                    </Text>
                    <Text className="mt-1 text-xl font-extrabold text-app-text dark:text-app-textDark">
                      {formatPoints(activeDetail.week52High)}
                    </Text>
                  </View>
                </View>
                <RangeBar
                  lowValue={activeDetail.week52Low}
                  highValue={activeDetail.week52High}
                  currentValue={displayLatestPrice}
                  markerToneClassName="bg-app-highlight dark:bg-app-highlightDark"
                />
                <Text className="mt-2 text-xs font-semibold text-app-text dark:text-app-textDark">
                  Current: {formatPoints(displayLatestPrice)}
                </Text>
              </View>

              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
                <Text className="text-sm font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                  Constituents
                </Text>
                <Text className="mt-2 text-sm font-semibold text-app-text dark:text-app-textDark">
                  Open a dedicated stock list for {detailDisplayCode} to browse and
                  search all companies smoothly.
                </Text>
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={handleOpenConstituents}
                  className="mt-4 rounded-xl border border-app-highlight/25 bg-app-highlight/5 px-4 py-3 dark:border-app-highlightDark/35 dark:bg-brand-white/5"
                >
                  <Text className="text-center text-sm font-bold text-app-highlight dark:text-app-highlightDark">
                    View {detailDisplayCode} Stocks
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      </ScrollView>

      <BottomSheetModal
        ref={indexSheetRef}
        snapPoints={indexSheetSnapPoints}
        enablePanDownToClose
        backdropComponent={indexSheetBackdrop}
        backgroundStyle={{
          backgroundColor: isDarkMode
            ? APP_COLORS.brand.purple
            : APP_COLORS.brand.white,
        }}
        handleIndicatorStyle={{
          backgroundColor: isDarkMode
            ? APP_COLORS.brand.white
            : APP_COLORS.brand.purple,
        }}
      >
        <BottomSheetFlatList
          data={ALL_DEFINITIONS}
          keyExtractor={(item: MarketIndexDefinition) => item.code}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingBottom: insets.bottom + 16,
          }}
          renderItem={({ item }: { item: MarketIndexDefinition }) => (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => handleSwitchIndex(item.code)}
              className={`flex-row items-center justify-between rounded-xl px-3 py-3 ${
                item.code === normalizedCode
                  ? "bg-brand-purple/10 dark:bg-brand-white/10"
                  : ""
              }`}
            >
              <View className="flex-1 pr-2">
                <Text
                  className={`text-base font-bold ${
                    item.code === normalizedCode
                      ? "text-brand-purple dark:text-brand-white"
                      : "text-app-text dark:text-app-textDark"
                  }`}
                >
                  {item.displayCode}
                </Text>
                <Text
                  className={`mt-0.5 text-xs font-semibold ${
                    item.code === normalizedCode
                      ? "text-brand-purple/70 dark:text-brand-white/70"
                      : "text-app-text/60 dark:text-app-textDark/60"
                  }`}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
              </View>
              {item.code === normalizedCode ? (
                <MaterialCommunityIcons
                  name="check"
                  size={20}
                  color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
                />
              ) : null}
            </TouchableOpacity>
          )}
        />
      </BottomSheetModal>
    </AppSafeAreaView>
  );
}
