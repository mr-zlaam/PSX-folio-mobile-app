import AppButton from "@/components/ui/app-button";
import {
  AppSkeletonBlock,
} from "@/components/ui/app-skeleton";
import RippleTouchableOpacity from "@/components/ui/ripple-touchable-opacity";
import { useGuardedRouter } from "@/src/lib/navigation";
import AppFeedbackModal, {
  AppFeedbackModalTone,
} from "@/components/ui/app-feedback-modal";
import ShariahChip from "@/components/ui/shariah-chip";
import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { useShariahSymbols } from "@/src/features/market/shariah-symbols";
import { hasUsableSymbolQuote } from "@/src/features/trade/quote-availability";
import {
  deriveSymbolQuoteFromConstituent,
  getCachedSymbolQuote,
  getCachedSymbols,
  getLatestSymbolQuote,
  getLatestSymbols,
  getSymbolQuoteFallback,
  PsxSymbol,
  SymbolQuote,
} from "@/src/features/trade/trade-data";
import { ensureBulkConstituentQuotes } from "@/src/lib/psx-client";
import {
  addMultipleSymbolsToWatchlist,
  getSavedWatchlistItems,
  replaceSavedWatchlistItems,
  removeSymbolFromWatchlist,
  WatchlistItem,
} from "@/src/features/watchlist/watchlist-store";
import { APP_COLORS } from "@/src/theme/colors";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetTextInput,
  BottomSheetView,
} from "@/components/ui/app-bottom-sheet-modal";
import {
  WATCHLIST_ROW_GAP,
  WatchlistSortableRow,
} from "@/src/features/watchlist/watchlist-sortable-row";
import {
  computeDragBounds,
  computeTargetIndex,
  reorderArray,
} from "@/src/features/watchlist/watchlist-reorder-math";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { useDeferredFocusEffect } from "@/src/lib/use-deferred-focus-effect";

import React from "react";
import {
  AppState,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  scrollTo,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useColorScheme } from "nativewind";
import AppSafeAreaView from "@/components/ui/app-safe-area-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const WATCHLIST_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

type WatchlistRow = {
  symbol: string;
  name: string;
  sectorName: string;
  quote: SymbolQuote;
};

type WatchlistNotice = {
  title: string;
  message: string;
  tone: AppFeedbackModalTone;
};

function getChangeTextClassName(change: number): string {
  if (change > 0) {
    return "text-success-green";
  }

  if (change < 0) {
    return "text-brand-red";
  }

  return "text-app-text dark:text-app-textDark";
}

function formatPrice(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  return value.toFixed(2);
}

function formatSignedPriceChange(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  if (value > 0) {
    return `+${value.toFixed(2)}`;
  }

  if (value < 0) {
    return `-${Math.abs(value).toFixed(2)}`;
  }

  return "0.00";
}

function formatSignedPercentage(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0%";
  }

  const absoluteValue = Math.abs(value).toFixed(2);
  if (value > 0) {
    return `+${absoluteValue}%`;
  }

  if (value < 0) {
    return `-${absoluteValue}%`;
  }

  return "0.00%";
}

function formatCompactVolume(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }

  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(2)}M`;
  }

  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(2)}K`;
  }

  return Math.round(value).toLocaleString("en-PK");
}

function formatQuoteAsOf(quote: SymbolQuote): string {
  if (!quote.asOf) {
    return quote.source === "fallback" ? "No market data yet" : "No timestamp";
  }

  const parsed = new Date(quote.asOf);
  if (Number.isNaN(parsed.getTime())) {
    return "No timestamp";
  }

  return `${parsed.toLocaleDateString("en-PK", {
    day: "2-digit",
    month: "short",
  })} ${parsed.toLocaleTimeString("en-PK", {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function buildSymbolsByCode(symbols: PsxSymbol[]): Map<string, PsxSymbol> {
  return new Map(symbols.map((symbol) => [symbol.symbol.trim().toUpperCase(), symbol]));
}

function Metric({
  label,
  value,
  isLoading = false,
}: {
  label: string;
  value: string;
  isLoading?: boolean;
}) {
  return (
    <View className="w-full">
      <Text className="text-[10px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark">
        {label}
      </Text>
      {isLoading ? (
        <AppSkeletonBlock
          className="mt-1"
          width={64}
          height={14}
          borderRadius={6}
        />
      ) : (
        <Text className="mt-0.5 text-sm font-bold text-app-text dark:text-app-textDark">
          {value}
        </Text>
      )}
    </View>
  );
}

function WatchlistCardSkeleton() {
  return (
    <View className="rounded-2xl bg-brand-white/95 px-3 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
      <View className="flex-row items-start justify-between gap-2">
        <View className="flex-1 pr-2">
          <View className="flex-row items-center gap-2">
            <AppSkeletonBlock width={62} height={22} borderRadius={8} />
            <AppSkeletonBlock width={28} height={16} borderRadius={8} />
          </View>
          <AppSkeletonBlock
            className="mt-2"
            width="78%"
            height={12}
            borderRadius={7}
          />
          <AppSkeletonBlock
            className="mt-2"
            width="52%"
            height={10}
            borderRadius={6}
          />
        </View>

        <View className="items-end">
          <AppSkeletonBlock width={34} height={24} borderRadius={8} />
          <AppSkeletonBlock
            className="mt-2"
            width={96}
            height={24}
            borderRadius={9}
          />
          <AppSkeletonBlock
            className="mt-2"
            width={86}
            height={12}
            borderRadius={7}
          />
        </View>
      </View>

      <View className="mt-3 flex-row flex-wrap gap-y-2">
        <View className="w-1/2 pr-2">
          <AppSkeletonBlock width={36} height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width={68}
            height={12}
            borderRadius={7}
          />
        </View>
        <View className="w-1/2 pl-2">
          <AppSkeletonBlock width={30} height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width={64}
            height={12}
            borderRadius={7}
          />
        </View>
        <View className="w-1/2 pr-2">
          <AppSkeletonBlock width={42} height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width={72}
            height={12}
            borderRadius={7}
          />
        </View>
        <View className="w-1/2 pl-2">
          <AppSkeletonBlock width={34} height={10} borderRadius={6} />
          <AppSkeletonBlock
            className="mt-2"
            width={70}
            height={12}
            borderRadius={7}
          />
        </View>
      </View>

      <AppSkeletonBlock
        className="mt-3"
        width="36%"
        height={10}
        borderRadius={6}
      />
    </View>
  );
}

const TOP_MARKET_CAP_DEFAULT_SYMBOLS: readonly PsxSymbol[] = [
  {
    symbol: "OGDC",
    name: "Oil & Gas Development Company Limited",
    sectorName: "OIL & GAS EXPLORATION COMPANIES",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "MARI",
    name: "Mari Energies Limited",
    sectorName: "OIL & GAS EXPLORATION COMPANIES",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "MEBL",
    name: "Meezan Bank Limited",
    sectorName: "COMMERCIAL BANKS",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "UBL",
    name: "United Bank Limited",
    sectorName: "COMMERCIAL BANKS",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "FFC",
    name: "Fauji Fertilizer Company Limited",
    sectorName: "FERTILIZER",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "MCB",
    name: "MCB Bank Limited",
    sectorName: "COMMERCIAL BANKS",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "PPL",
    name: "Pakistan Petroleum Limited",
    sectorName: "OIL & GAS EXPLORATION COMPANIES",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "LUCK",
    name: "Lucky Cement Limited",
    sectorName: "CEMENT",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "HUBC",
    name: "The Hub Power Company Limited",
    sectorName: "POWER GENERATION & DISTRIBUTION",
    isETF: false,
    isDebt: false,
  },
  {
    symbol: "SYS",
    name: "Systems Limited",
    sectorName: "TECHNOLOGY & COMMUNICATION",
    isETF: false,
    isDebt: false,
  },
];

export default function WatchlistTabScreen() {
  const router = useGuardedRouter();
  const { isShariahCompliantSymbol } = useShariahSymbols();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const inputPlaceholderTextColor = isDarkMode
    ? "rgba(255, 255, 255, 0.42)"
    : "rgba(20, 10, 38, 0.32)";
  const addSheetRef = React.useRef<BottomSheetModal>(null);
  const addSheetSnapPoints = React.useMemo(() => ["72%", "92%"], []);

  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedSymbolsToAdd, setSelectedSymbolsToAdd] = React.useState<string[]>([]);
  const [watchlistSearchQuery, setWatchlistSearchQuery] = React.useState("");
  const [allSymbols, setAllSymbols] = React.useState<PsxSymbol[]>([]);
  const [watchlistItems, setWatchlistItems] = React.useState<WatchlistItem[]>([]);
  const [rows, setRows] = React.useState<WatchlistRow[]>([]);
  const rowsRef = React.useRef<WatchlistRow[]>([]);
  rowsRef.current = rows;

  const scrollRef = useAnimatedRef<Animated.ScrollView>();
  const activeIndex = useSharedValue(-1);
  const targetIndex = useSharedValue(-1);
  const dragTranslationY = useSharedValue(0);
  const dragStartScrollY = useSharedValue(0);
  const scrollOffsetY = useSharedValue(0);
  const scrollViewTopY = useSharedValue(0);
  const viewportHeight = useSharedValue(0);
  const contentHeight = useSharedValue(0);
  const autoScrollVelocity = useSharedValue(0);
  const rowHeights = useSharedValue<number[]>([]);
  const rowHeightsBySymbolRef = React.useRef<Map<string, number>>(new Map());

  const [deleteCandidateSymbol, setDeleteCandidateSymbol] = React.useState<string | null>(
    null
  );
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [isHydrating, setIsHydrating] = React.useState(true);
  const [hasLoadedWatchlistItems, setHasLoadedWatchlistItems] = React.useState(false);
  const [isLoadingRows, setIsLoadingRows] = React.useState(false);
  const [notice, setNotice] = React.useState<WatchlistNotice | null>(null);
  const watchlistSkeletonCardCount = React.useMemo(
    () =>
      Math.max(
        3,
        Math.ceil(Math.max(windowHeight - insets.bottom - 260, 320) / 200)
      ),
    [insets.bottom, windowHeight]
  );

  const filteredSymbols = React.useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();
    if (normalizedQuery.length < 1) {
      if (allSymbols.length === 0) {
        return [...TOP_MARKET_CAP_DEFAULT_SYMBOLS];
      }
      const byCode = new Map(
        allSymbols.map((item) => [item.symbol.toUpperCase(), item])
      );
      return TOP_MARKET_CAP_DEFAULT_SYMBOLS.map(
        (defaultItem) => byCode.get(defaultItem.symbol) ?? defaultItem
      );
    }

    return allSymbols
      .filter((symbol) => {
        const symbolMatch = symbol.symbol.toLowerCase().includes(normalizedQuery);
        const nameMatch = symbol.name.toLowerCase().includes(normalizedQuery);
        return symbolMatch || nameMatch;
      })
      .slice(0, 10);
  }, [allSymbols, searchQuery]);

  const filteredWatchlistRows = React.useMemo(() => {
    const normalizedQuery = watchlistSearchQuery.trim().toLowerCase();
    if (normalizedQuery.length === 0) {
      return rows;
    }

    return rows.filter((row) => {
      const symbolMatch = row.symbol.toLowerCase().includes(normalizedQuery);
      const nameMatch = row.name.toLowerCase().includes(normalizedQuery);
      const sectorMatch = row.sectorName.toLowerCase().includes(normalizedQuery);
      return symbolMatch || nameMatch || sectorMatch;
    });
  }, [rows, watchlistSearchQuery]);

  const canReorderRows = React.useMemo(
    () => watchlistSearchQuery.trim().length === 0 && rows.length > 1,
    [rows.length, watchlistSearchQuery]
  );

  const displayedRows = React.useMemo(
    () => (canReorderRows ? rows : filteredWatchlistRows),
    [canReorderRows, filteredWatchlistRows, rows]
  );

  const showNotice = React.useCallback(
    (title: string, message: string, tone: AppFeedbackModalTone) => {
      setNotice({ title, message, tone });
    },
    []
  );

  const closeNotice = React.useCallback(() => {
    setNotice(null);
  }, []);

  const openAddSheet = React.useCallback(() => {
    setSelectedSymbolsToAdd([]);
    setSearchQuery("");
    addSheetRef.current?.present();
  }, []);

  const closeAddSheet = React.useCallback(() => {
    setSelectedSymbolsToAdd([]);
    setSearchQuery("");
    addSheetRef.current?.dismiss();
  }, []);

  const closeDeleteCandidateModal = React.useCallback(() => {
    setDeleteCandidateSymbol(null);
  }, []);

  const addSheetBackdrop = React.useCallback(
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

  const loadWatchlistFromCache = React.useCallback(
    async (items: WatchlistItem[], symbolsByCode: Map<string, PsxSymbol>) => {
      if (items.length === 0) {
        setRows([]);
        return true;
      }

      const quotePairs = await Promise.all(
        items.map(async (item) => {
          const cachedQuote = await getCachedSymbolQuote(item.symbol);
          const quote = cachedQuote ?? getSymbolQuoteFallback(item.symbol);
          return [item, quote] as const;
        })
      );

      const hasAnyUsable = quotePairs.some(([, quote]) =>
        hasUsableSymbolQuote(quote)
      );
      if (hasAnyUsable) {
        setRows(
          quotePairs.map(([item, quote]) => {
            const symbolMeta = symbolsByCode.get(item.symbol);
            return {
              symbol: item.symbol,
              name: symbolMeta?.name ?? item.symbol,
              sectorName: symbolMeta?.sectorName ?? "UNKNOWN",
              quote,
            };
          })
        );
      }

      return quotePairs.every(([, quote]) => hasUsableSymbolQuote(quote));
    },
    []
  );

  const loadWatchlistLatest = React.useCallback(
    async (
      items: WatchlistItem[],
      symbolsByCode: Map<string, PsxSymbol>,
      forceLive = false
    ) => {
      if (items.length === 0) {
        setRows([]);
        return;
      }

      const bulkQuotesMap = await ensureBulkConstituentQuotes({ forceLive }).catch(
        () => null
      );

      const quotePairs = await Promise.all(
        items.map(async (item) => {
          const normalizedSymbol = item.symbol.trim().toUpperCase();
          const bulkItem = bulkQuotesMap?.get(normalizedSymbol);
          if (bulkItem && bulkItem.current > 0) {
            return [
              item,
              deriveSymbolQuoteFromConstituent(bulkItem, "live"),
            ] as const;
          }
          const quote = await getLatestSymbolQuote(normalizedSymbol, {
            forceLive,
            preferBulkConstituents: !forceLive,
          });
          return [item, quote] as const;
        })
      );

      setRows(
        quotePairs.map(([item, quote]) => {
          const symbolMeta = symbolsByCode.get(item.symbol);
          return {
            symbol: item.symbol,
            name: symbolMeta?.name ?? item.symbol,
            sectorName: symbolMeta?.sectorName ?? "UNKNOWN",
            quote,
          };
        })
      );
    },
    []
  );

  const hydrateWatchlist = React.useCallback(async (
    preferCachedFirst = true,
    forceLive = false
  ) => {
    setIsLoadingRows(true);
    try {
      const [items, cachedSymbols] = await Promise.all([
        getSavedWatchlistItems(),
        getCachedSymbols(),
      ]);

      setWatchlistItems(items);
      setHasLoadedWatchlistItems(true);

      if (cachedSymbols.length > 0) {
        setAllSymbols(cachedSymbols);
      }

      let hasUsableCachedRows = false;
      if (preferCachedFirst) {
        hasUsableCachedRows = await loadWatchlistFromCache(
          items,
          buildSymbolsByCode(cachedSymbols)
        );
      }

      const hasUsableCachedSymbols = cachedSymbols.length >= 200;
      let isMarketOpen = true;
      if (!forceLive) {
        try {
          const cachedMarketStatus = await getCachedDpsMarketStatus();
          isMarketOpen = cachedMarketStatus.uiStatus === "OPEN";
        } catch {
          isMarketOpen = true;
        }
      }

      const shouldFetchLiveSymbols =
        forceLive || isMarketOpen || !hasUsableCachedSymbols;
      const shouldFetchLiveQuotes =
        forceLive || isMarketOpen || !hasUsableCachedRows;

      let symbolsForRows = cachedSymbols;
      if (shouldFetchLiveSymbols) {
        const latestSymbols = await getLatestSymbols();
        if (latestSymbols.length > 0) {
          setAllSymbols(latestSymbols);
          symbolsForRows = latestSymbols;
        }
      }

      if (!shouldFetchLiveQuotes) {
        return;
      }

      const symbolsByCode = buildSymbolsByCode(symbolsForRows);
      await loadWatchlistLatest(items, symbolsByCode, forceLive);
    } finally {
      setIsLoadingRows(false);
    }
  }, [loadWatchlistFromCache, loadWatchlistLatest]);

  const persistReorderedRows = React.useCallback(
    async (nextRows: WatchlistRow[]) => {
      const addedAtBySymbol = new Map(
        watchlistItems.map((watchlistItem) => [
          watchlistItem.symbol,
          watchlistItem.addedAt,
        ])
      );
      const nextAddedAtFallback = new Date().toISOString();
      const nextItems: WatchlistItem[] = nextRows.map((row) => ({
        symbol: row.symbol,
        addedAt: addedAtBySymbol.get(row.symbol) ?? nextAddedAtFallback,
      }));

      setRows(nextRows);
      setWatchlistItems(nextItems);

      try {
        await replaceSavedWatchlistItems(nextItems);
      } catch {
        showNotice(
          "Reorder Failed",
          "Could not save the new watchlist order. Please try again.",
          "error"
        );
      }
    },
    [showNotice, watchlistItems]
  );

  const bootstrap = React.useCallback(async () => {
    setIsHydrating(true);
    try {
      await hydrateWatchlist(true);
    } finally {
      setIsHydrating(false);
    }
  }, [hydrateWatchlist]);

  React.useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  React.useEffect(() => {
    const intervalId = setInterval(() => {
      void hydrateWatchlist(true);
    }, WATCHLIST_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [hydrateWatchlist]);

  useDeferredFocusEffect(
    React.useCallback(() => {
      void hydrateWatchlist(true);
    }, [hydrateWatchlist]),
    { delayMs: 350, minIntervalMs: 15_000 }
  );

  React.useEffect(() => {
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void hydrateWatchlist(true);
      }
    });

    return () => {
      appStateSubscription.remove();
    };
  }, [hydrateWatchlist]);

  const handlePullToRefresh = React.useCallback(async () => {
    setIsRefreshing(true);
    try {
      await hydrateWatchlist(false, true);
    } finally {
      setIsRefreshing(false);
    }
  }, [hydrateWatchlist]);

  const toggleSymbolSelection = React.useCallback((symbol: string) => {
    const normalizedSymbol = symbol.trim().toUpperCase();
    if (normalizedSymbol.length === 0) {
      return;
    }

    setSelectedSymbolsToAdd((currentSelected) => {
      if (currentSelected.includes(normalizedSymbol)) {
        return currentSelected.filter((item) => item !== normalizedSymbol);
      }
      return [...currentSelected, normalizedSymbol];
    });
  }, []);

  const handleAddSelectedSymbols = React.useCallback(async () => {
    if (selectedSymbolsToAdd.length === 0) {
      return;
    }

    try {
      const addedSymbols = await addMultipleSymbolsToWatchlist(
        selectedSymbolsToAdd
      );
      if (addedSymbols.length === 0) {
        showNotice(
          "Already Added",
          "Selected stocks are already in your watchlist.",
          "info"
        );
        return;
      }

      const nowIso = new Date().toISOString();
      const allKnownSymbols = [...allSymbols, ...TOP_MARKET_CAP_DEFAULT_SYMBOLS];
      closeAddSheet();

      setWatchlistItems((currentItems) => {
        const existingSet = new Set(currentItems.map((item) => item.symbol));
        const newItems: WatchlistItem[] = addedSymbols
          .filter((sym) => !existingSet.has(sym))
          .map((sym) => ({
            symbol: sym,
            addedAt: nowIso,
          }));
        return [...newItems, ...currentItems];
      });

      setRows((currentRows) => {
        const existingSet = new Set(currentRows.map((row) => row.symbol));
        const newRows: WatchlistRow[] = addedSymbols
          .filter((sym) => !existingSet.has(sym))
          .map((sym) => {
            const symbolMeta = allKnownSymbols.find(
              (symbolItem) => symbolItem.symbol === sym
            );
            return {
              symbol: sym,
              name: symbolMeta?.name ?? sym,
              sectorName: symbolMeta?.sectorName ?? "UNKNOWN",
              quote: getSymbolQuoteFallback(sym),
            };
          });
        return [...newRows, ...currentRows];
      });

      showNotice(
        "Added to Watchlist",
        addedSymbols.length === 1
          ? `${addedSymbols[0]} has been added successfully.`
          : `${addedSymbols.length} stocks (${addedSymbols.join(", ")}) have been added successfully.`,
        "success"
      );
      setIsLoadingRows(true);
      void hydrateWatchlist(false, true);
    } catch {
      showNotice("Add Failed", "Could not add selected stocks to watchlist.", "error");
    }
  }, [allSymbols, closeAddSheet, hydrateWatchlist, selectedSymbolsToAdd, showNotice]);

  const handleRemoveSymbol = React.useCallback(
    async (symbol: string) => {
      try {
        await removeSymbolFromWatchlist(symbol);
        setWatchlistItems((currentItems) =>
          currentItems.filter((item) => item.symbol !== symbol)
        );
        setRows((currentRows) => currentRows.filter((row) => row.symbol !== symbol));
        setDeleteCandidateSymbol((currentSymbol) =>
          currentSymbol === symbol ? null : currentSymbol
        );
      } catch {
        showNotice("Remove Failed", "Could not remove symbol.", "error");
      }
    },
    [showNotice]
  );

  const shouldShowCenterLoader = !hasLoadedWatchlistItems;
  const shouldShowEmptyState = hasLoadedWatchlistItems && watchlistItems.length === 0;
  const shouldShowRowsLoader =
    watchlistItems.length > 0 && rows.length === 0 && (isHydrating || isLoadingRows);
  const deleteCandidateRow = React.useMemo(
    () =>
      deleteCandidateSymbol
        ? rows.find((row) => row.symbol === deleteCandidateSymbol) ?? null
        : null,
    [deleteCandidateSymbol, rows]
  );

  const displayedRowsRef = React.useRef<WatchlistRow[]>([]);
  displayedRowsRef.current = displayedRows;

  const syncRowHeightsSharedValue = React.useCallback(() => {
    rowHeights.value = displayedRowsRef.current.map(
      (row) => rowHeightsBySymbolRef.current.get(row.symbol) ?? 184
    );
  }, [rowHeights]);

  const rowOrderKey = React.useMemo(
    () => displayedRows.map((row) => row.symbol).join("|"),
    [displayedRows]
  );

  React.useLayoutEffect(() => {
    syncRowHeightsSharedValue();
    if (activeIndex.value >= 0) {
      activeIndex.value = -1;
      targetIndex.value = -1;
      dragTranslationY.value = 0;
      autoScrollVelocity.value = 0;
    }
  }, [
    activeIndex,
    autoScrollVelocity,
    dragTranslationY,
    rowOrderKey,
    syncRowHeightsSharedValue,
    targetIndex,
  ]);

  const handleMeasureRowHeight = React.useCallback(
    (symbol: string, height: number) => {
      const previous = rowHeightsBySymbolRef.current.get(symbol);
      if (previous !== undefined && Math.abs(previous - height) < 1) {
        return;
      }
      rowHeightsBySymbolRef.current.set(symbol, height);
      syncRowHeightsSharedValue();
    },
    [syncRowHeightsSharedValue]
  );

  const triggerDragStartHaptic = React.useCallback(() => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {
      // Ignore haptic failures on unsupported devices.
    }
  }, []);

  const triggerTargetChangeHaptic = React.useCallback(() => {
    try {
      void Haptics.selectionAsync();
    } catch {
      // Ignore haptic failures on unsupported devices.
    }
  }, []);

  const handleCommitReorder = React.useCallback(
    (fromIndex: number, toIndex: number) => {
      const currentList = rowsRef.current;
      const nextRows = reorderArray(currentList, fromIndex, toIndex);
      const didChange =
        nextRows.length === currentList.length &&
        nextRows.some((row, idx) => row.symbol !== currentList[idx]?.symbol);

      if (!didChange) {
        activeIndex.value = -1;
        targetIndex.value = -1;
        dragTranslationY.value = 0;
        autoScrollVelocity.value = 0;
        return;
      }

      rowsRef.current = nextRows;
      void persistReorderedRows(nextRows);
    },
    [
      activeIndex,
      autoScrollVelocity,
      dragTranslationY,
      persistReorderedRows,
      targetIndex,
    ]
  );

  const handleRowPress = React.useCallback(
    (symbol: string) => {
      router.push({
        pathname: "/stock-detail",
        params: {
          symbol,
          origin: "watchlist",
        },
      });
    },
    [router]
  );

  const handleRowLongPress = React.useCallback((symbol: string) => {
    setDeleteCandidateSymbol(symbol);
  }, []);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollOffsetY.value = event.contentOffset.y;
    },
  });

  const autoScrollFrameCallback = useFrameCallback(() => {
    "worklet";
    const active = activeIndex.value;
    const velocity = autoScrollVelocity.value;
    if (active < 0 || velocity === 0) {
      return;
    }

    const maxScroll = Math.max(0, contentHeight.value - viewportHeight.value);
    const nextScroll = Math.max(0, Math.min(maxScroll, scrollOffsetY.value + velocity));
    if (nextScroll === scrollOffsetY.value) {
      return;
    }

    scrollTo(scrollRef, 0, nextScroll, false);
    scrollOffsetY.value = nextScroll;

    const heights = rowHeights.value;
    const rawDelta =
      dragTranslationY.value + (nextScroll - dragStartScrollY.value);
    const bounds = computeDragBounds(active, heights, WATCHLIST_ROW_GAP);
    const clampedDelta = Math.max(bounds.minY, Math.min(bounds.maxY, rawDelta));
    const nextTarget = computeTargetIndex(
      active,
      clampedDelta,
      heights,
      WATCHLIST_ROW_GAP
    );
    if (nextTarget !== targetIndex.value) {
      targetIndex.value = nextTarget;
    }
  }, false);

  const handleDragActiveChange = React.useCallback(
    (isActive: boolean) => {
      autoScrollFrameCallback.setActive(isActive);
    },
    [autoScrollFrameCallback]
  );

  React.useEffect(
    () => () => {
      autoScrollFrameCallback.setActive(false);
    },
    [autoScrollFrameCallback]
  );

  const renderWatchlistRow = React.useCallback(
    (item: WatchlistRow, index: number) => {
      const hasQuote = hasUsableSymbolQuote(item.quote);
      const isQuotePending =
        !hasQuote && (isHydrating || isLoadingRows || isRefreshing);

      return (
        <WatchlistSortableRow
          key={item.symbol}
          symbol={item.symbol}
          index={index}
          canReorder={canReorderRows}
          isDarkMode={isDarkMode}
          scrollRef={scrollRef}
          activeIndex={activeIndex}
          targetIndex={targetIndex}
          dragTranslationY={dragTranslationY}
          dragStartScrollY={dragStartScrollY}
          scrollOffsetY={scrollOffsetY}
          scrollViewTopY={scrollViewTopY}
          viewportHeight={viewportHeight}
          autoScrollVelocity={autoScrollVelocity}
          rowHeights={rowHeights}
          onMeasureHeight={handleMeasureRowHeight}
          onDragStartHaptic={triggerDragStartHaptic}
          onTargetChangeHaptic={triggerTargetChangeHaptic}
          onDragActiveChange={handleDragActiveChange}
          onCommitReorder={handleCommitReorder}
          onPress={handleRowPress}
          onLongPress={handleRowLongPress}
        >
          <View className="flex-row items-start justify-between gap-2">
            <View className="flex-1 pr-2">
              <View className="flex-row items-center gap-2">
                <Text className="text-xl font-extrabold text-app-text dark:text-app-textDark">
                  {item.symbol}
                </Text>
                {isShariahCompliantSymbol(item.symbol) ? (
                  <ShariahChip compact />
                ) : null}
              </View>
              <Text
                className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark"
                numberOfLines={2}
              >
                {item.name}
              </Text>
              <Text
                className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-app-text dark:text-app-textDark"
                numberOfLines={1}
              >
                {item.sectorName}
              </Text>
            </View>

            <View className="items-end">
              {canReorderRows ? <View className="h-8 w-10" /> : null}

              {isQuotePending ? (
                <>
                  <AppSkeletonBlock
                    className="mt-2"
                    width={76}
                    height={24}
                    borderRadius={8}
                  />
                  <AppSkeletonBlock
                    className="mt-1.5"
                    width={92}
                    height={14}
                    borderRadius={6}
                  />
                </>
              ) : (
                <>
                  <Text className="mt-2 text-2xl font-extrabold text-app-text dark:text-app-textDark">
                    {hasQuote ? formatPrice(item.quote.lastPrice) : "--"}
                  </Text>
                  <Text
                    className={[
                      "mt-1 text-sm font-extrabold",
                      hasQuote
                        ? getChangeTextClassName(item.quote.change)
                        : "text-app-text dark:text-app-textDark opacity-60",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    {hasQuote
                      ? `${formatSignedPriceChange(item.quote.change)} (${formatSignedPercentage(
                          item.quote.changePct
                        )})`
                      : "--"}
                  </Text>
                </>
              )}
            </View>
          </View>

          <View className="mt-3 flex-row flex-wrap gap-y-2">
            <View className="w-1/2 pr-2">
              <Metric
                label="High"
                value={hasQuote ? formatPrice(item.quote.highPrice) : "--"}
                isLoading={isQuotePending}
              />
            </View>
            <View className="w-1/2 pl-2">
              <Metric
                label="Low"
                value={hasQuote ? formatPrice(item.quote.lowPrice) : "--"}
                isLoading={isQuotePending}
              />
            </View>
            <View className="w-1/2 pr-2">
              <Metric
                label="Volume"
                value={hasQuote ? formatCompactVolume(item.quote.lastVolume) : "--"}
                isLoading={isQuotePending}
              />
            </View>
            <View className="w-1/2 pl-2">
              <Metric
                label="LDCP"
                value={hasQuote ? formatPrice(item.quote.previousClose) : "--"}
                isLoading={isQuotePending}
              />
            </View>
          </View>

          {isQuotePending ? (
            <AppSkeletonBlock
              className="mt-2.5"
              width={120}
              height={11}
              borderRadius={6}
            />
          ) : (
            <Text className="mt-2 text-[11px] font-semibold text-app-text dark:text-app-textDark">
              Updated: {formatQuoteAsOf(item.quote)}
            </Text>
          )}
        </WatchlistSortableRow>
      );
    },
    [
      activeIndex,
      autoScrollVelocity,
      canReorderRows,
      dragStartScrollY,
      dragTranslationY,
      handleCommitReorder,
      handleDragActiveChange,
      handleMeasureRowHeight,
      handleRowLongPress,
      handleRowPress,
      isDarkMode,
      isHydrating,
      isLoadingRows,
      isRefreshing,
      isShariahCompliantSymbol,
      rowHeights,
      scrollOffsetY,
      scrollRef,
      scrollViewTopY,
      targetIndex,
      triggerDragStartHaptic,
      triggerTargetChangeHaptic,
      viewportHeight,
    ]
  );

  return (
    <AppSafeAreaView
      edges={["top", "left", "right"]}
      className="flex-1 bg-app-bg dark:bg-app-bgDark"
    >
      {shouldShowCenterLoader ? (
        <View
          key="watchlist-center-loader"
          className="w-full flex-1 gap-3 px-5 pt-3.5"
          style={{ minHeight: Math.max(windowHeight - insets.bottom - 220, 460) }}
        >
          <View className="rounded-2xl bg-brand-white/95 px-4 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
            <AppSkeletonBlock width={126} height={22} borderRadius={9} />
            <AppSkeletonBlock
              className="mt-3"
              width="100%"
              height={38}
              borderRadius={12}
            />
          </View>
          {Array.from({ length: watchlistSkeletonCardCount }).map((_, index) => (
            <WatchlistCardSkeleton key={`watchlist-card-skeleton-${index}`} />
          ))}
        </View>
      ) : shouldShowEmptyState ? (
        <View
          key="watchlist-empty"
          className="flex-1 items-center justify-center px-6"
        >
          <Text className="text-3xl font-extrabold text-app-text dark:text-app-textDark">
            Watchlist
          </Text>
          <Text className="mt-3 text-center text-sm font-semibold text-app-text dark:text-app-textDark">
            No stocks in watchlist.
          </Text>
          <View className="mt-6 w-full max-w-xs">
            <AppButton
              label="Add Stocks"
              variant="primary"
              size="md"
              onPress={openAddSheet}
            />
          </View>
        </View>
      ) : shouldShowRowsLoader ? (
        <View key="watchlist-rows-loader" className="flex-1 gap-3 px-5 pt-3.5">
          <View className="rounded-2xl bg-brand-white/95 px-4 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
            <View className="flex-row items-center justify-between">
              <Text className="text-2xl font-extrabold text-app-text dark:text-app-textDark">
                Watchlist
              </Text>
              <Text className="text-xs font-semibold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                {watchlistItems.length} stocks
              </Text>
            </View>
          </View>
          {Array.from({
            length: Math.min(
              Math.max(watchlistItems.length, 1),
              watchlistSkeletonCardCount
            ),
          }).map((_, index) => (
            <WatchlistCardSkeleton key={`watchlist-rows-skeleton-${index}`} />
          ))}
        </View>
      ) : (
        <Animated.ScrollView
          ref={scrollRef}
          key="watchlist-rows-list"
          className="flex-1"
          onScroll={scrollHandler}
          scrollEventThrottle={16}
          onContentSizeChange={(_width, height) => {
            contentHeight.value = height;
          }}
          onLayout={(event) => {
            viewportHeight.value = event.nativeEvent.layout.height;
          }}
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: 14,
            paddingBottom: insets.bottom + 100,
            gap: WATCHLIST_ROW_GAP,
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
          <View className="rounded-2xl bg-brand-white/95 px-4 py-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
            <View className="flex-row items-center justify-between">
              <Text className="text-2xl font-extrabold text-app-text dark:text-app-textDark">
                Watchlist
              </Text>
              <Text className="text-xs font-semibold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                {watchlistItems.length} stocks
              </Text>
            </View>

            <TextInput
              value={watchlistSearchQuery}
              onChangeText={setWatchlistSearchQuery}
              placeholder="Search in watchlist"
              placeholderTextColor={inputPlaceholderTextColor}
              className="mt-3 rounded-xl border border-app-highlight/20 bg-app-highlight/5 px-3 py-2 text-sm font-semibold text-app-text dark:border-app-highlightDark/30 dark:bg-brand-white/5 dark:text-app-textDark"
            />
            {canReorderRows ? (
              <Text className="mt-2 text-xs font-semibold text-app-text dark:text-app-textDark">
                Drag handle to reorder cards. Long-press a card to remove it.
              </Text>
            ) : (
              <Text className="mt-2 text-xs font-semibold text-app-text dark:text-app-textDark">
                Search is active. Clear search to reorder cards.
              </Text>
            )}
          </View>

          {displayedRows.length === 0 ? (
            <View className="rounded-2xl bg-brand-white/95 p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
              <Text className="text-sm font-semibold text-app-text dark:text-app-textDark">
                No stock matches your search.
              </Text>
            </View>
          ) : (
            <View style={{ gap: WATCHLIST_ROW_GAP }}>
              {displayedRows.map((item, index) => renderWatchlistRow(item, index))}
            </View>
          )}
        </Animated.ScrollView>
      )}

      {watchlistItems.length > 0 ? (
        <Pressable
          onPress={openAddSheet}
          className="absolute right-5 h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-app-highlight shadow-md shadow-app-highlight/30 dark:shadow-none dark:bg-app-highlightDark"
          android_ripple={{
            color: "rgba(0, 0, 0, 0.42)",
            borderless: false,
            foreground: true,
          }}
          style={{
            bottom: Math.max(12, insets.bottom + 8),
          }}
        >
          <MaterialCommunityIcons
            name="plus"
            size={30}
            color={isDarkMode ? APP_COLORS.brand.purple : APP_COLORS.brand.white}
          />
        </Pressable>
      ) : null}

      <BottomSheetModal
        ref={addSheetRef}
        snapPoints={addSheetSnapPoints}
        enableDynamicSizing={false}
        enablePanDownToClose
        keyboardBehavior="extend"
        keyboardBlurBehavior="restore"
        android_keyboardInputMode="adjustResize"
        backdropComponent={addSheetBackdrop}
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
            flex: 1,
            paddingHorizontal: 16,
            paddingBottom: insets.bottom + 16,
            paddingTop: 8,
          }}
        >
          <Text className="text-center text-xs font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
            Add Stocks
          </Text>

          <BottomSheetTextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search symbol or company"
            placeholderTextColor={inputPlaceholderTextColor}
            className="mt-3 rounded-xl border border-app-highlight/12 bg-app-highlight/5 px-3 py-2 text-sm font-semibold text-app-text dark:border-app-highlightDark/12 dark:bg-brand-white/5 dark:text-app-textDark"
          />

          {selectedSymbolsToAdd.length > 0 ? (
            <View className="mt-2.5 flex-row flex-wrap gap-1.5">
              {selectedSymbolsToAdd.map((selSymbol) => (
                <TouchableOpacity
                  key={selSymbol}
                  activeOpacity={0.85}
                  onPress={() => toggleSymbolSelection(selSymbol)}
                  className="flex-row items-center gap-1 rounded-lg bg-app-highlight px-2.5 py-1 dark:bg-app-highlightDark"
                >
                  <Text className="text-xs font-bold text-brand-white dark:text-brand-purple">
                    {selSymbol}
                  </Text>
                  <MaterialCommunityIcons
                    name="close-circle"
                    size={14}
                    color={
                      isDarkMode
                        ? APP_COLORS.brand.purple
                        : APP_COLORS.brand.white
                    }
                  />
                </TouchableOpacity>
              ))}
            </View>
          ) : null}

          <View className="mt-3 flex-row items-center justify-between">
            <Text className="text-[11px] font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
              {searchQuery.trim().length === 0
                ? "Top 10 Stocks by Market Cap"
                : "Search Results"}
            </Text>
            <Text className="text-[11px] font-semibold text-app-text/70 dark:text-app-textDark/70">
              Tap multiple to select
            </Text>
          </View>

          {filteredSymbols.length === 0 ? (
            <View className="flex-1 justify-center">
              <Text className="mt-3 text-xs font-semibold text-app-text dark:text-app-textDark">
                No symbol found.
              </Text>
            </View>
          ) : (
            <ScrollView
              className="mt-2 flex-1"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View className="gap-2 pb-2">
                {filteredSymbols.map((symbol) => {
                  const alreadyAdded = watchlistItems.some(
                    (item) => item.symbol === symbol.symbol
                  );
                  const isSelected = selectedSymbolsToAdd.includes(symbol.symbol);

                  return (
                    <TouchableOpacity
                      key={symbol.symbol}
                      activeOpacity={0.88}
                      disabled={alreadyAdded}
                      onPress={() => {
                        toggleSymbolSelection(symbol.symbol);
                      }}
                      className={[
                        "rounded-xl border px-3 py-2.5",
                        alreadyAdded
                          ? "border-app-highlight/10 bg-app-highlight/8 dark:border-app-highlightDark/12 dark:bg-brand-white/8"
                          : isSelected
                            ? "border-app-highlight bg-app-highlight/15 dark:border-app-highlightDark dark:bg-brand-white/15"
                            : "border-app-highlight/10 bg-brand-white/90 dark:border-app-highlightDark/12 dark:bg-brand-white/5",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <View className="flex-row items-center justify-between gap-2">
                        <View className="flex-1">
                          <View className="flex-row items-center gap-2">
                            <Text className="text-sm font-bold text-app-text dark:text-app-textDark">
                              {symbol.symbol}
                            </Text>
                            {isShariahCompliantSymbol(symbol.symbol) ? (
                              <ShariahChip compact />
                            ) : null}
                          </View>
                          <Text
                            className="mt-1 text-xs font-semibold text-app-text dark:text-app-textDark"
                            numberOfLines={1}
                          >
                            {symbol.name}
                          </Text>
                        </View>
                        <View className="flex-row items-center gap-1">
                          {!alreadyAdded ? (
                            <MaterialCommunityIcons
                              name={
                                isSelected
                                  ? "checkbox-marked-circle"
                                  : "plus-circle-outline"
                              }
                              size={18}
                              color={
                                isDarkMode
                                  ? APP_COLORS.brand.white
                                  : APP_COLORS.brand.purple
                              }
                            />
                          ) : null}
                          <Text className="text-[11px] font-bold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
                            {alreadyAdded
                              ? "Added"
                              : isSelected
                                ? "Selected"
                                : "Select"}
                          </Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          )}

          <View className="mt-3 flex-row gap-2.5">
            <TouchableOpacity
              activeOpacity={0.9}
              onPress={closeAddSheet}
              className="flex-1 rounded-xl bg-button-neutral px-4 py-3 dark:border dark:border-app-highlightDark/12 dark:bg-brand-white/5"
            >
              <Text className="text-center text-sm font-bold text-app-highlight dark:text-app-highlightDark">
                Close
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.9}
              disabled={selectedSymbolsToAdd.length === 0}
              onPress={() => {
                void handleAddSelectedSymbols();
              }}
              className={[
                "flex-1 rounded-xl bg-app-highlight px-4 py-3 dark:bg-app-highlightDark",
                selectedSymbolsToAdd.length === 0 ? "opacity-45" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <Text className="text-center text-sm font-bold text-brand-white dark:text-brand-purple">
                {selectedSymbolsToAdd.length > 0
                  ? `Add Selected (${selectedSymbolsToAdd.length})`
                  : "Add Selected"}
              </Text>
            </TouchableOpacity>
          </View>
        </BottomSheetView>
      </BottomSheetModal>

      <Modal
        visible={deleteCandidateRow !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeDeleteCandidateModal}
      >
        <View className="flex-1 items-center justify-center bg-brand-purple/70 px-6">
          <View className="w-full max-w-md rounded-3xl border border-app-highlight/20 bg-app-bg p-5 shadow-sm dark:border-app-highlightDark/20 dark:bg-app-bgDark">
            <Text className="text-xs font-bold uppercase tracking-wide text-brand-red">
              Confirm Remove
            </Text>
            <Text className="mt-3 text-xl font-extrabold text-app-text dark:text-app-textDark">
              Remove {deleteCandidateRow?.symbol ?? "stock"} from watchlist?
            </Text>
            <Text className="mt-2 text-sm font-semibold leading-6 text-app-text dark:text-app-textDark">
              This stock will be removed from your watchlist.
            </Text>

            <View className="mt-5 flex-row gap-3">
              <RippleTouchableOpacity
                activeOpacity={0.9}
                onPress={closeDeleteCandidateModal}
                className="flex-1 items-center justify-center overflow-hidden rounded-2xl border border-app-highlight/15 bg-app-highlight/8 px-4 py-3 dark:border-brand-white/15 dark:bg-brand-white/10"
              >
                <Text className="text-sm font-semibold tracking-wide text-app-highlight dark:text-app-highlightDark">
                  Cancel
                </Text>
              </RippleTouchableOpacity>
              <RippleTouchableOpacity
                activeOpacity={0.9}
                onPress={() => {
                  if (!deleteCandidateRow?.symbol) {
                    closeDeleteCandidateModal();
                    return;
                  }

                  void handleRemoveSymbol(deleteCandidateRow.symbol);
                }}
                className="flex-1 items-center justify-center overflow-hidden rounded-2xl bg-button-danger px-4 py-3"
              >
                <Text className="text-sm font-semibold tracking-wide text-brand-white">
                  Delete
                </Text>
              </RippleTouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      <AppFeedbackModal
        visible={notice !== null}
        title={notice?.title ?? ""}
        message={notice?.message ?? ""}
        tone={notice?.tone ?? "info"}
        actionLabel="Done"
        onClose={closeNotice}
      />
    </AppSafeAreaView>
  );
}
