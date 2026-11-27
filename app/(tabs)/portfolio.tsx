import React from "react";
import { useGuardedRouter } from "@/src/lib/navigation";
import { useDeferredFocusEffect } from "@/src/lib/use-deferred-focus-effect";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import {
  AppState,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  TouchableOpacity,
  View,
} from "react-native";

import * as DocumentPicker from "expo-document-picker";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import AppSafeAreaView from "@/components/ui/app-safe-area-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useColorScheme } from "nativewind";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
} from "@/components/ui/app-bottom-sheet-modal";
import AppFeedbackModal, {
  AppFeedbackModalTone,
} from "@/components/ui/app-feedback-modal";
import AppBackgroundRefreshIndicator from "@/components/ui/app-background-refresh-indicator";
import {
  AppListScreenSkeleton,
  AppSkeletonBlock,
} from "@/components/ui/app-skeleton";
import ShariahChip from "@/components/ui/shariah-chip";
import {
  exportPortfolioBackupCsv,
  exportPortfolioWorkbookBackup,
  importPortfolioWorkbookBackupFromFile,
} from "@/src/features/backup/portfolio-workbook-backup";
import { useShariahSymbols } from "@/src/features/market/shariah-symbols";
import {
  getPortfolioHoldingsWithCachedQuotes,
  getPortfolioHoldingsWithLatestQuotes,
  PortfolioHolding,
} from "@/src/features/portfolio/portfolio-data";
import { hasUsablePortfolioHoldingQuote } from "@/src/features/trade/quote-availability";
import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { subscribeToTradeMutations } from "@/src/features/trade/trade-events";
import {
  formatCompactPKRAmount,
  formatPKRAmount,
  formatSignedPercentage,
} from "@/src/features/home/home-formatters";
import {
  getPortfolioDisplayModePreference,
  getPortfolioGroupingModePreference,
  setPortfolioDisplayModePreference,
  setPortfolioGroupingModePreference,
} from "@/src/lib/app-preferences";
import { useBackgroundSyncIndicator } from "@/src/lib/use-background-sync-indicator";
import { APP_COLORS } from "@/src/theme/colors";

const PORTFOLIO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

type PortfolioGroupingMode = "companies" | "sectors";
type PortfolioDisplayMode = "price" | "percentage";
type BackupNoticeState = {
  title: string;
  message: string;
  tone: AppFeedbackModalTone;
};

type SectorAggregate = {
  sectorName: string;
  value: number;
  pnl: number;
  pnlPct: number;
  sharePct: number;
  holdingCount: number;
  hasUsableQuotes: boolean;
};

function getValueToneClassName(value: number): string {
  if (value > 0) {
    return "text-success-green";
  }

  if (value < 0) {
    return "text-brand-red";
  }

  return "text-app-text dark:text-app-textDark";
}

function formatCompactNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }

  return Math.round(value).toLocaleString("en-PK");
}

function formatSignedPriceDelta(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  const signPrefix = value > 0 ? "+" : "";
  return `${signPrefix}${value.toFixed(2)}`;
}

function formatUnsignedPercentage(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0%";
  }

  return `${Math.abs(value).toFixed(1)}%`;
}

function isCompactPkrValue(value: number): boolean {
  if (!Number.isFinite(value)) {
    return false;
  }

  return Math.abs(value) >= 100_000;
}

function buildSectorAggregates(holdings: PortfolioHolding[]): SectorAggregate[] {
  const totalValue = holdings.reduce((sum, holding) => sum + holding.marketValue, 0);
  const bySector = new Map<
    string,
    Omit<SectorAggregate, "pnlPct" | "sharePct">
  >();

  for (const holding of holdings) {
    const sectorName = holding.sectorName?.trim().length
      ? holding.sectorName.trim().toUpperCase()
      : "UNKNOWN";

    const current = bySector.get(sectorName) ?? {
      sectorName,
      value: 0,
      pnl: 0,
      holdingCount: 0,
      hasUsableQuotes: false,
    };

    current.value += holding.marketValue;
    current.pnl += holding.pnl;
    current.holdingCount += 1;
    if (hasUsablePortfolioHoldingQuote(holding)) {
      current.hasUsableQuotes = true;
    }

    bySector.set(sectorName, current);
  }

  return Array.from(bySector.values())
    .map((sector) => {
      const invested = holdings
        .filter((holding) => {
          const normalizedSector = holding.sectorName?.trim().length
            ? holding.sectorName.trim().toUpperCase()
            : "UNKNOWN";
          return normalizedSector === sector.sectorName;
        })
        .reduce((sum, holding) => sum + holding.invested, 0);
      const pnlPct = invested === 0 ? 0 : (sector.pnl / invested) * 100;
      const sharePct = totalValue === 0 ? 0 : (sector.value / totalValue) * 100;

      return {
        ...sector,
        pnlPct,
        sharePct,
      };
    })
    .sort((firstSector, secondSector) => secondSector.value - firstSector.value);
}

function FilterRowOption({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";

  return (
    <TouchableOpacity
      activeOpacity={0.88}
      onPress={onPress}
      className={[
        "flex-row items-center justify-between rounded-xl border px-3 py-3",
        selected
          ? "border-app-highlight/20 bg-app-highlight/8 dark:border-app-highlightDark/14 dark:bg-brand-white/8"
          : "border-app-highlight/12 bg-brand-white dark:border-app-highlightDark/12 dark:bg-brand-white/5",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Text
        className={[
          "text-sm font-semibold",
          selected
            ? "text-app-highlight dark:text-app-highlightDark"
            : "text-app-text dark:text-app-textDark",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {label}
      </Text>
      <MaterialCommunityIcons
        name={selected ? "check-circle" : "checkbox-blank-circle-outline"}
        size={18}
        color={
          selected
            ? isDarkMode
              ? APP_COLORS.brand.white
              : APP_COLORS.brand.purple
            : isDarkMode
              ? "rgba(255, 255, 255, 0.55)"
              : "rgba(40, 40, 43, 0.55)"
        }
      />
    </TouchableOpacity>
  );
}

function CompactHoldingCard({
  holding,
  displayMode,
  totalInvested,
  isShariahCompliant,
  isFetchingQuotes,
  onPress,
}: {
  holding: PortfolioHolding;
  displayMode: PortfolioDisplayMode;
  totalInvested: number;
  isShariahCompliant: boolean;
  isFetchingQuotes: boolean;
  onPress: () => void;
}) {
  const hasUsableQuote = hasUsablePortfolioHoldingQuote(holding);
  const isQuotePending = !hasUsableQuote && isFetchingQuotes;
  const changeValueText = !hasUsableQuote
    ? "--"
    : displayMode === "price"
      ? formatSignedPriceDelta(holding.priceDiff)
      : formatSignedPercentage(holding.priceDiffPct);
  const changeToneClassName = !hasUsableQuote
    ? "text-app-text dark:text-app-textDark opacity-60"
    : displayMode === "price"
      ? getValueToneClassName(holding.priceDiff)
      : getValueToneClassName(holding.priceDiffPct);
  const investedSharePct =
    totalInvested === 0 ? 0 : (holding.invested / totalInvested) * 100;
  const isPriceMode = displayMode === "price";
  const isInvestedCompact = isPriceMode && isCompactPkrValue(holding.invested);
  const investedValueText =
    isPriceMode
      ? isInvestedCompact
        ? formatCompactPKRAmount(holding.invested, { compactFrom: 100_000 })
        : formatPKRAmount(holding.invested)
      : formatUnsignedPercentage(investedSharePct);
  const investedLabel = isPriceMode ? "Invested" : "Invested Share";
  const currentSharePct =
    totalInvested === 0 ? 0 : (holding.marketValue / totalInvested) * 100;
  const isCurrentCompact = isPriceMode && isCompactPkrValue(holding.marketValue);
  const currentValueText = !hasUsableQuote
    ? "--"
    : isPriceMode
      ? isCurrentCompact
        ? formatCompactPKRAmount(holding.marketValue, { compactFrom: 100_000 })
        : formatPKRAmount(holding.marketValue)
      : formatUnsignedPercentage(currentSharePct);
  const currentLabel = isPriceMode ? "Current" : "Current Value";
  const currentValueToneClassName = !hasUsableQuote
    ? "text-app-text dark:text-app-textDark opacity-60"
    : getValueToneClassName(holding.pnl);
  const [activeMetricTooltipKey, setActiveMetricTooltipKey] = React.useState<
    "invested" | "current" | null
  >(null);
  const metricTooltipTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  React.useEffect(() => {
    return () => {
      if (metricTooltipTimeoutRef.current) {
        clearTimeout(metricTooltipTimeoutRef.current);
      }
    };
  }, []);

  const showMetricTooltip = React.useCallback(
    (metricKey: "invested" | "current") => {
      setActiveMetricTooltipKey(metricKey);
      if (metricTooltipTimeoutRef.current) {
        clearTimeout(metricTooltipTimeoutRef.current);
      }

      metricTooltipTimeoutRef.current = setTimeout(() => {
        setActiveMetricTooltipKey((currentValue) =>
          currentValue === metricKey ? null : currentValue
        );
      }, 2000);
    },
    []
  );

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={onPress}
      className="rounded-2xl bg-brand-white px-3 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10"
    >
      <View className="flex-row items-start justify-between">
        <View className="mr-2 flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-xl font-extrabold text-app-text dark:text-app-textDark">
              {holding.symbol}
            </Text>
            {isShariahCompliant ? <ShariahChip compact /> : null}
          </View>
          <Text
            className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark"
            numberOfLines={1}
          >
            {holding.companyName}
          </Text>
        </View>

        <View className="items-end">
          {isQuotePending ? (
            <>
              <AppSkeletonBlock width={72} height={24} borderRadius={8} />
              <AppSkeletonBlock
                className="mt-1.5"
                width={56}
                height={16}
                borderRadius={6}
              />
            </>
          ) : (
            <>
              <Text className="text-2xl font-extrabold text-app-text dark:text-app-textDark">
                {hasUsableQuote ? holding.currentPrice.toFixed(2) : "--"}
              </Text>
              <Text
                className={["mt-1 text-base font-extrabold", changeToneClassName]
                  .filter(Boolean)
                  .join(" ")}
              >
                {changeValueText}
              </Text>
            </>
          )}
        </View>
      </View>

      <View className="mt-3 flex-row items-start justify-between">
        <View>
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            High
          </Text>
          {isQuotePending ? (
            <AppSkeletonBlock className="mt-1" width={48} height={14} borderRadius={6} />
          ) : (
            <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
              {hasUsableQuote ? holding.highPrice.toFixed(2) : "--"}
            </Text>
          )}
        </View>

        <View>
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            Low
          </Text>
          {isQuotePending ? (
            <AppSkeletonBlock className="mt-1" width={48} height={14} borderRadius={6} />
          ) : (
            <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
              {hasUsableQuote ? holding.lowPrice.toFixed(2) : "--"}
            </Text>
          )}
        </View>

        <View>
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            Volume
          </Text>
          {isQuotePending ? (
            <AppSkeletonBlock className="mt-1" width={48} height={14} borderRadius={6} />
          ) : (
            <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
              {hasUsableQuote ? formatCompactNumber(holding.lastVolume) : "--"}
            </Text>
          )}
        </View>

        <View>
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            LDC
          </Text>
          {isQuotePending ? (
            <AppSkeletonBlock className="mt-1" width={48} height={14} borderRadius={6} />
          ) : (
            <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
              {hasUsableQuote ? holding.previousClose.toFixed(2) : "--"}
            </Text>
          )}
        </View>
      </View>

      <View className="mt-3 flex-row items-center justify-between rounded-xl bg-app-highlight/5 px-3 py-2 dark:bg-brand-white/5">
        <View className="flex-1 pr-3">
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            {investedLabel}
          </Text>
          <View className="relative mt-1 self-start">
            {isPriceMode &&
            isInvestedCompact &&
            activeMetricTooltipKey === "invested" ? (
              <View className="absolute -top-9 left-0 z-20 rounded-lg bg-app-highlight px-2.5 py-1.5 dark:bg-brand-white/90">
                <Text className="text-[11px] font-semibold text-brand-white dark:text-brand-purple">
                  {formatPKRAmount(holding.invested)}
                </Text>
              </View>
            ) : null}
            <TouchableOpacity
              activeOpacity={isPriceMode && isInvestedCompact ? 0.82 : 1}
              disabled={!(isPriceMode && isInvestedCompact)}
              onPress={() => showMetricTooltip("invested")}
            >
              <Text className="text-sm font-extrabold text-app-text dark:text-app-textDark">
                {investedValueText}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View className="h-7 w-px bg-app-highlight/20 dark:bg-brand-white/15" />

        <View className="flex-1 items-end pl-3">
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
            {currentLabel}
          </Text>
          <View className="relative mt-1 self-end">
            {isPriceMode &&
            isCurrentCompact &&
            activeMetricTooltipKey === "current" ? (
              <View className="absolute -top-9 right-0 z-20 rounded-lg bg-app-highlight px-2.5 py-1.5 dark:bg-brand-white/90">
                <Text className="text-[11px] font-semibold text-brand-white dark:text-brand-purple">
                  {formatPKRAmount(holding.marketValue)}
                </Text>
              </View>
            ) : null}
            <TouchableOpacity
              activeOpacity={isPriceMode && isCurrentCompact && hasUsableQuote ? 0.82 : 1}
              disabled={!(isPriceMode && isCurrentCompact && hasUsableQuote)}
              onPress={() => showMetricTooltip("current")}
            >
              {isQuotePending ? (
                <AppSkeletonBlock width={68} height={14} borderRadius={6} />
              ) : (
                <Text
                  className={[
                    "text-sm font-extrabold",
                    currentValueToneClassName,
                  ]
                    .filter(Boolean)
                    .join(" ")}
                >
                  {currentValueText}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

function SectorCard({
  sector,
  displayMode,
  isFetchingQuotes,
  onPress,
}: {
  sector: SectorAggregate;
  displayMode: PortfolioDisplayMode;
  isFetchingQuotes: boolean;
  onPress: () => void;
}) {
  const isSectorQuotePending = !sector.hasUsableQuotes && isFetchingQuotes;
  const headlineValue = !sector.hasUsableQuotes
    ? "--"
    : displayMode === "price"
      ? formatPKRAmount(sector.value)
      : formatUnsignedPercentage(sector.sharePct);
  const headlineLabel = displayMode === "price" ? "Total Value" : "Portfolio Share";

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={onPress}
      className="rounded-2xl bg-brand-white px-3 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10"
    >
      <View className="flex-row items-start justify-between">
        <View className="mr-2 flex-1">
          <Text className="text-base font-extrabold text-app-text dark:text-app-textDark">
            {sector.sectorName}
          </Text>
          <Text className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark">
            {sector.holdingCount} {sector.holdingCount === 1 ? "company" : "companies"}
          </Text>
        </View>

        <View className="items-end">
          {isSectorQuotePending ? (
            <AppSkeletonBlock width={78} height={18} borderRadius={7} />
          ) : (
            <Text className="text-lg font-extrabold text-app-text dark:text-app-textDark">
              {headlineValue}
            </Text>
          )}
          <Text className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark">
            {headlineLabel}
          </Text>
        </View>
      </View>

      <View className="mt-3 flex-row items-center justify-between">
        <Text className="text-xs font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
          Profit / Loss
        </Text>
        {isSectorQuotePending ? (
          <AppSkeletonBlock width={58} height={14} borderRadius={6} />
        ) : (
          <Text
            className={[
              "text-sm font-extrabold",
              sector.hasUsableQuotes
                ? getValueToneClassName(sector.pnl)
                : "text-app-text dark:text-app-textDark opacity-60",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            {sector.hasUsableQuotes ? formatSignedPercentage(sector.pnlPct) : "--"}
          </Text>
        )}
      </View>
    </TouchableOpacity>
  );
}

export default function PortfolioTabScreen() {
  const router = useGuardedRouter();
  const { isShariahCompliantSymbol } = useShariahSymbols();
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const [holdings, setHoldings] = React.useState<PortfolioHolding[]>([]);
  const [isInitialLoading, setIsInitialLoading] = React.useState(true);
  const [isFetchingQuotes, setIsFetchingQuotes] = React.useState(false);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isBackupBusy, setIsBackupBusy] = React.useState(false);
  const [groupingMode, setGroupingMode] = React.useState<PortfolioGroupingMode>("companies");
  const [displayMode, setDisplayMode] = React.useState<PortfolioDisplayMode>("percentage");
  const [backupNotice, setBackupNotice] = React.useState<BackupNoticeState | null>(
    null
  );
  const [hasHydratedViewPreferences, setHasHydratedViewPreferences] =
    React.useState(false);
  const {
    isBackgroundSyncing,
  } = useBackgroundSyncIndicator();
  const filterSheetRef = React.useRef<BottomSheetModal>(null);
  const filterSheetSnapPoints = React.useMemo(() => ["44%"], []);
  const exportSheetRef = React.useRef<BottomSheetModal>(null);
  const exportSheetSnapPoints = React.useMemo(() => ["44%"], []);
  const sectorAggregates = React.useMemo(() => buildSectorAggregates(holdings), [holdings]);
  const totalInvested = React.useMemo(
    () => holdings.reduce((sum, holding) => sum + holding.invested, 0),
    [holdings]
  );

  const refreshPortfolio = React.useCallback(async (
    preferCachedFirst = true,
    forceLive = false,
    showLoader = false
  ) => {
    if (showLoader) {
      setIsInitialLoading(true);
    }

    let hasAllUsableCachedQuotes = false;
    try {
      if (preferCachedFirst) {
        const cachedHoldings = await getPortfolioHoldingsWithCachedQuotes();
        const hasAnyUsableCachedQuote =
          cachedHoldings.length === 0 ||
          cachedHoldings.some(hasUsablePortfolioHoldingQuote);
        hasAllUsableCachedQuotes = cachedHoldings.every(
          hasUsablePortfolioHoldingQuote
        );

        if (!showLoader || hasAnyUsableCachedQuote) {
          setHoldings(cachedHoldings);
        }
        if (showLoader && hasAnyUsableCachedQuote) {
          setIsInitialLoading(false);
        }
      }

      let isMarketOpen = true;
      if (!forceLive) {
        try {
          const cachedMarketStatus = await getCachedDpsMarketStatus();
          isMarketOpen = cachedMarketStatus.uiStatus === "OPEN";
        } catch {
          isMarketOpen = true;
        }
      }

      const shouldFetchLiveQuotes =
        forceLive || isMarketOpen || !hasAllUsableCachedQuotes;
      if (!shouldFetchLiveQuotes) {
        return;
      }

      setIsFetchingQuotes(true);
      const latestHoldings = await getPortfolioHoldingsWithLatestQuotes({
        forceLive,
      });
      setHoldings(latestHoldings);
    } finally {
      setIsFetchingQuotes(false);
      if (showLoader) {
        setIsInitialLoading(false);
      }
    }
  }, []);

  const handlePullToRefresh = React.useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refreshPortfolio(false, true);
    } finally {
      setIsRefreshing(false);
    }
  }, [refreshPortfolio]);

  React.useEffect(() => {
    let isMounted = true;

    async function hydrateViewPreferences() {
      const [savedGroupingMode, savedDisplayMode] = await Promise.all([
        getPortfolioGroupingModePreference(),
        getPortfolioDisplayModePreference(),
      ]);

      if (!isMounted) {
        return;
      }

      setGroupingMode(savedGroupingMode);
      setDisplayMode(savedDisplayMode);
      setHasHydratedViewPreferences(true);
    }

    void hydrateViewPreferences();

    return () => {
      isMounted = false;
    };
  }, []);

  React.useEffect(() => {
    if (!hasHydratedViewPreferences) {
      return;
    }

    void setPortfolioGroupingModePreference(groupingMode);
    void setPortfolioDisplayModePreference(displayMode);
  }, [displayMode, groupingMode, hasHydratedViewPreferences]);

  React.useEffect(() => {
    void refreshPortfolio(true, false, true);
    const intervalId = setInterval(() => {
      void refreshPortfolio(true);
    }, PORTFOLIO_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [refreshPortfolio]);

  useDeferredFocusEffect(
    React.useCallback(() => {
      void refreshPortfolio(true);
    }, [refreshPortfolio]),
    { delayMs: 350, minIntervalMs: 15_000 }
  );

  React.useEffect(() => {
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshPortfolio(true);
      }
    });

    return () => {
      appStateSubscription.remove();
    };
  }, [refreshPortfolio]);

  React.useEffect(() => {
    const unsubscribe = subscribeToTradeMutations(() => {
      void refreshPortfolio(true);
    });

    return unsubscribe;
  }, [refreshPortfolio]);

  const handleOpenHolding = React.useCallback(
    (symbol: string) => {
      router.push({
        pathname: "/portfolio-position",
        params: {
          symbol: symbol.trim().toUpperCase(),
        },
      });
    },
    [router]
  );

  const handleOpenSector = React.useCallback(
    (sectorName: string) => {
      router.push({
        pathname: "/portfolio-sector",
        params: {
          sector: sectorName.trim().toUpperCase(),
          display: displayMode,
        },
      });
    },
    [displayMode, router]
  );

  const handleCloseBackupNotice = React.useCallback(() => {
    setBackupNotice(null);
  }, []);

  const openFilterSheet = React.useCallback(() => {
    filterSheetRef.current?.present();
  }, []);

  const openExportSheet = React.useCallback(() => {
    exportSheetRef.current?.present();
  }, []);

  const filterSheetBackdrop = React.useCallback(
    (props: React.ComponentProps<typeof BottomSheetBackdrop>) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        pressBehavior="close"
      />
    ),
    []
  );

  const exportSheetBackdrop = React.useCallback(
    (props: React.ComponentProps<typeof BottomSheetBackdrop>) => (
      <BottomSheetBackdrop
        {...props}
        appearsOnIndex={0}
        disappearsOnIndex={-1}
        pressBehavior="close"
      />
    ),
    []
  );

  const handleExportCsv = React.useCallback(async () => {
    if (isBackupBusy) {
      return;
    }

    setIsBackupBusy(true);
    try {
      const exportSummary = await exportPortfolioBackupCsv();
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (sharingAvailable) {
        await Sharing.shareAsync(exportSummary.fileUri, {
          mimeType: "text/csv",
          dialogTitle: "Export Portfolio CSV Backup",
          UTI: "public.comma-separated-values-text",
        });
      }
      setBackupNotice({
        title: "CSV Backup Exported",
        message: `Backup file prepared with ${exportSummary.rows} rows.`,
        tone: "success",
      });
    } catch (error) {
      setBackupNotice({
        title: "Export Failed",
        message:
          error instanceof Error ? error.message : "Unable to export CSV.",
        tone: "error",
      });
    } finally {
      setIsBackupBusy(false);
      exportSheetRef.current?.dismiss();
    }
  }, [isBackupBusy]);

  const handleExportPdf = React.useCallback(async () => {
    if (isBackupBusy) {
      return;
    }

    setIsBackupBusy(true);
    try {
      const totalInvestedVal = totalInvested;
      const totalMarketValue = holdings.reduce(
        (sum, h) => sum + h.marketValue,
        0
      );
      const totalPnl = totalMarketValue - totalInvestedVal;
      const totalPnlPct =
        totalInvestedVal > 0
          ? (totalPnl / totalInvestedVal) * 100
          : 0;

      const rowsHtml = holdings
        .map(
          (h) => `
          <tr>
            <td>${h.symbol}</td>
            <td style="color:${h.pnl >= 0 ? "#16a34a" : "#dc2626"}">${h.pnl.toFixed(2)}</td>
            <td style="color:${h.pnlPct >= 0 ? "#16a34a" : "#dc2626"}">${h.pnlPct.toFixed(2)}%</td>
            <td>${h.marketValue.toFixed(2)}</td>
            <td>${h.invested.toFixed(2)}</td>
            <td>${h.units}</td>
          </tr>`
        )
        .join("");

      const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, Helvetica, sans-serif; padding: 24px; color: #111; }
    h1 { font-size: 24px; margin-bottom: 4px; }
    .subtitle { font-size: 14px; color: #666; margin-bottom: 20px; }
    .summary { display: flex; gap: 16px; margin-bottom: 24px; flex-wrap: wrap; }
    .summary-card { background: #f4f4f5; border-radius: 10px; padding: 14px 18px; flex: 1; min-width: 120px; }
    .summary-card .label { font-size: 11px; text-transform: uppercase; color: #666; letter-spacing: 0.5px; }
    .summary-card .value { font-size: 20px; font-weight: 700; margin-top: 4px; }
    .summary-card .value.positive { color: #16a34a; }
    .summary-card .value.negative { color: #dc2626; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { background: #f4f4f5; text-align: left; padding: 10px 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px; color: #555; }
    td { padding: 10px 8px; border-bottom: 1px solid #e4e4e7; }
    .footer { margin-top: 24px; font-size: 11px; color: #999; text-align: center; }
  </style>
</head>
<body>
  <h1>Portfolio Report</h1>
  <p class="subtitle">Generated ${new Date().toLocaleDateString("en-PK", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
  <div class="summary">
    <div class="summary-card">
      <div class="label">Invested</div>
      <div class="value">${totalInvestedVal.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</div>
    </div>
    <div class="summary-card">
      <div class="label">Market Value</div>
      <div class="value">${totalMarketValue.toLocaleString("en-PK", { minimumFractionDigits: 2 })}</div>
    </div>
    <div class="summary-card">
      <div class="label">P&amp;L</div>
      <div class="value ${totalPnl >= 0 ? "positive" : "negative"}">${totalPnl >= 0 ? "+" : ""}${totalPnl.toFixed(2)}</div>
    </div>
    <div class="summary-card">
      <div class="label">P&amp;L %</div>
      <div class="value ${totalPnlPct >= 0 ? "positive" : "negative"}">${totalPnlPct >= 0 ? "+" : ""}${totalPnlPct.toFixed(2)}%</div>
    </div>
  </div>
  <table>
    <thead>
      <tr>
        <th>Symbol</th>
        <th>P&amp;L</th>
        <th>P&amp;L %</th>
        <th>Market Value</th>
        <th>Invested</th>
        <th>Shares</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <p class="footer">PSX Folio — Portfolio Report</p>
</body>
</html>`;

      const { uri } = await Print.printToFileAsync({ html });
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (sharingAvailable) {
        await Sharing.shareAsync(uri, {
          mimeType: "application/pdf",
          dialogTitle: "Export Portfolio PDF",
          UTI: "com.adobe.pdf",
        });
      }
      setBackupNotice({
        title: "PDF Exported",
        message: `Portfolio PDF exported with ${holdings.length} holdings.`,
        tone: "success",
      });
    } catch (error) {
      setBackupNotice({
        title: "Export Failed",
        message: error instanceof Error ? error.message : "Unable to export PDF.",
        tone: "error",
      });
    } finally {
      setIsBackupBusy(false);
      exportSheetRef.current?.dismiss();
    }
  }, [holdings, totalInvested, isBackupBusy]);

  const handleExportXls = React.useCallback(async () => {
    if (isBackupBusy) {
      return;
    }

    setIsBackupBusy(true);
    try {
      const exportSummary = await exportPortfolioWorkbookBackup();
      const sharingAvailable = await Sharing.isAvailableAsync();
      if (sharingAvailable) {
        await Sharing.shareAsync(exportSummary.fileUri, {
          mimeType: "application/vnd.ms-excel",
          dialogTitle: "Export Portfolio XLS Backup",
          UTI: "com.microsoft.excel.xls",
        });
      }
      setBackupNotice({
        title: "XLS Exported",
        message: `Backup file prepared with ${exportSummary.rows} rows.`,
        tone: "success",
      });
    } catch (error) {
      setBackupNotice({
        title: "Export Failed",
        message: error instanceof Error ? error.message : "Unable to export XLS.",
        tone: "error",
      });
    } finally {
      setIsBackupBusy(false);
      exportSheetRef.current?.dismiss();
    }
  }, [isBackupBusy]);

  const handleImportBackup = React.useCallback(async () => {
    if (isBackupBusy) {
      return;
    }

    setIsBackupBusy(true);
    try {
      const pickerResult = await DocumentPicker.getDocumentAsync({
        type: "*/*",
        copyToCacheDirectory: Platform.OS !== "android",
        multiple: false,
      });

      if (pickerResult.canceled) {
        return;
      }

      const selectedAsset = pickerResult.assets[0];
      if (!selectedAsset?.uri) {
        throw new Error("Selected file is not accessible.");
      }

      const importSummary = await importPortfolioWorkbookBackupFromFile({
        uri: selectedAsset.uri,
        base64: selectedAsset.base64,
        file: selectedAsset.file,
      });
      await refreshPortfolio();

      setBackupNotice({
        title: "Backup Imported",
        message: [
          `Trades: ${importSummary.trades}`,
          `Deposits: ${importSummary.deposits}`,
          `Dividends: ${importSummary.dividends}`,
          `Bonus Shares: ${importSummary.bonuses}`,
        ].join("\n"),
        tone: "success",
      });
    } catch (error) {
      const message =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : "Unable to import backup.";
      setBackupNotice({
        title: "Import Failed",
        message,
        tone: "error",
      });
    } finally {
      setIsBackupBusy(false);
    }
  }, [isBackupBusy, refreshPortfolio]);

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
          paddingBottom: insets.bottom + 88,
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
        <View className="gap-4">
          <View className="flex-row items-center justify-between">
            <Text className="text-3xl font-extrabold text-app-text dark:text-app-textDark">
              Portfolio
            </Text>
            <View className="flex-row items-center gap-2">
              <TouchableOpacity
                activeOpacity={0.88}
                disabled={isBackupBusy}
                onPress={openExportSheet}
                className={[
                  "rounded-xl bg-app-highlight/10 px-3 py-2 dark:bg-brand-white/10",
                  isBackupBusy ? "opacity-50" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <Text className="text-sm font-semibold text-app-highlight dark:text-app-highlightDark">
                  Export
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.88}
                disabled={isBackupBusy}
                onPress={handleImportBackup}
                className={[
                  "rounded-xl bg-app-highlight/10 px-3 py-2 dark:bg-brand-white/10",
                  isBackupBusy ? "opacity-50" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                <Text className="text-sm font-semibold text-app-highlight dark:text-app-highlightDark">
                  Import
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.88}
                onPress={openFilterSheet}
                className="h-[40px] w-[40px] items-center justify-center rounded-xl bg-app-highlight/10 dark:bg-brand-white/10"
              >
                <MaterialCommunityIcons
                  name={
                    groupingMode !== "companies" || displayMode !== "percentage"
                      ? "filter-check-outline"
                      : "filter-variant"
                  }
                  size={20}
                  color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
                />
              </TouchableOpacity>
            </View>
          </View>

          <View className="flex-row items-center justify-end">
            <AppBackgroundRefreshIndicator
              visible={isBackgroundSyncing}
              label="Refreshing"
            />
          </View>

          {isInitialLoading ? (
            <View key="portfolio-loading" className="gap-3">
              <View className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/30 dark:bg-brand-white/10">
                <AppSkeletonBlock width="36%" height={12} borderRadius={7} />
                <AppSkeletonBlock
                  className="mt-3"
                  width="100%"
                  height={36}
                  borderRadius={12}
                />
              </View>
              <AppListScreenSkeleton cardCount={4} />
            </View>
          ) : holdings.length === 0 ? (
            <View
              key="portfolio-empty"
              className="rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10"
            >
              <Text className="text-base font-semibold text-app-text dark:text-app-textDark">
                No holdings yet.
              </Text>
              <Text className="mt-2 text-sm text-app-text dark:text-app-textDark">
                Buy shares first, then your portfolio cards will appear here.
              </Text>
            </View>
          ) : groupingMode === "companies" ? (
            <View key="portfolio-companies" className="gap-3">
              {holdings.map((holding) => (
                <CompactHoldingCard
                  key={holding.symbol}
                  holding={holding}
                  displayMode={displayMode}
                  totalInvested={totalInvested}
                  isShariahCompliant={isShariahCompliantSymbol(holding.symbol)}
                  isFetchingQuotes={isFetchingQuotes}
                  onPress={() => handleOpenHolding(holding.symbol)}
                />
              ))}
            </View>
          ) : (
            <View key="portfolio-sectors" className="gap-3">
              {sectorAggregates.map((sector) => (
                <SectorCard
                  key={sector.sectorName}
                  sector={sector}
                  displayMode={displayMode}
                  isFetchingQuotes={isFetchingQuotes}
                  onPress={() => handleOpenSector(sector.sectorName)}
                />
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <AppFeedbackModal
        visible={backupNotice !== null}
        title={backupNotice?.title ?? ""}
        message={backupNotice?.message ?? ""}
        tone={backupNotice?.tone ?? "info"}
        onClose={handleCloseBackupNotice}
      />

      <BottomSheetModal
        ref={filterSheetRef}
        snapPoints={filterSheetSnapPoints}
        enablePanDownToClose
        backdropComponent={filterSheetBackdrop}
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
        <BottomSheetView
          style={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: insets.bottom + 16,
          }}
        >
          <Text className="text-lg font-extrabold text-app-text dark:text-app-textDark">
            Portfolio Filters
          </Text>

          <View className="mt-4 rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/12 dark:bg-brand-white/10">
            <Text className="text-[11px] font-bold uppercase tracking-wide text-app-text dark:text-app-textDark">
              Group By (select one)
            </Text>
            <View className="mt-2 gap-2">
              <FilterRowOption
                label="Sectors"
                selected={groupingMode === "sectors"}
                onPress={() => setGroupingMode("sectors")}
              />
              <FilterRowOption
                label="Companies"
                selected={groupingMode === "companies"}
                onPress={() => setGroupingMode("companies")}
              />
            </View>

            <Text className="mt-4 text-[11px] font-bold uppercase tracking-wide text-app-text dark:text-app-textDark">
              Value Mode (select one)
            </Text>
            <View className="mt-2 gap-2">
              <FilterRowOption
                label="Percentage"
                selected={displayMode === "percentage"}
                onPress={() => setDisplayMode("percentage")}
              />
              <FilterRowOption
                label="Price"
                selected={displayMode === "price"}
                onPress={() => setDisplayMode("price")}
              />
            </View>
          </View>
        </BottomSheetView>
      </BottomSheetModal>

      <BottomSheetModal
        ref={exportSheetRef}
        snapPoints={exportSheetSnapPoints}
        enablePanDownToClose
        backdropComponent={exportSheetBackdrop}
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
        <BottomSheetView
          style={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: insets.bottom + 16,
          }}
        >
          <Text className="text-lg font-extrabold text-app-text dark:text-app-textDark">
            Export Portfolio
          </Text>

          <View className="mt-4 gap-2">
            <TouchableOpacity
              activeOpacity={0.88}
              disabled={isBackupBusy}
              onPress={handleExportCsv}
              className="flex-row items-center gap-3 rounded-2xl border border-app-highlight/15 bg-app-highlight/5 p-4 dark:border-app-highlightDark/12 dark:bg-brand-white/8"
            >
              <MaterialCommunityIcons
                name="file-delimited-outline"
                size={24}
                color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
              />
              <View className="flex-1">
                <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                  CSV (Backup)
                </Text>
                <Text className="text-xs text-app-text dark:text-app-textDark opacity-60">
                  Full CSV backup with trades, deposits &amp; dividends
                </Text>
              </View>
              <MaterialCommunityIcons
                name="download"
                size={20}
                color={isDarkMode ? "rgba(255,255,255,0.4)" : "rgba(40,40,43,0.4)"}
              />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.88}
              disabled={isBackupBusy}
              onPress={handleExportPdf}
              className="flex-row items-center gap-3 rounded-2xl border border-app-highlight/15 bg-app-highlight/5 p-4 dark:border-app-highlightDark/12 dark:bg-brand-white/8"
            >
              <MaterialCommunityIcons
                name="file-pdf-box"
                size={24}
                color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
              />
              <View className="flex-1">
                <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                  PDF
                </Text>
                <Text className="text-xs text-app-text dark:text-app-textDark opacity-60">
                  Formatted report with holdings and summary
                </Text>
              </View>
              <MaterialCommunityIcons
                name="download"
                size={20}
                color={isDarkMode ? "rgba(255,255,255,0.4)" : "rgba(40,40,43,0.4)"}
              />
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.88}
              disabled={isBackupBusy}
              onPress={handleExportXls}
              className="flex-row items-center gap-3 rounded-2xl border border-app-highlight/15 bg-app-highlight/5 p-4 dark:border-app-highlightDark/12 dark:bg-brand-white/8"
            >
              <MaterialCommunityIcons
                name="file-excel-box"
                size={24}
                color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
              />
              <View className="flex-1">
                <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                  XLS (Backup)
                </Text>
                <Text className="text-xs text-app-text dark:text-app-textDark opacity-60">
                  Full workbook backup with trades and dividends
                </Text>
              </View>
              <MaterialCommunityIcons
                name="download"
                size={20}
                color={isDarkMode ? "rgba(255,255,255,0.4)" : "rgba(40,40,43,0.4)"}
              />
            </TouchableOpacity>
          </View>
        </BottomSheetView>
      </BottomSheetModal>
    </AppSafeAreaView>
  );
}
