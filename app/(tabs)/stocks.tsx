
import AppBackIconButton from "@/components/ui/app-back-icon-button";
import {
  StockConstituentCard,
  StockConstituentCardSkeleton,
} from "@/components/ui/stock-constituent-card";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useColorScheme } from "nativewind";
import React from "react";
import {
  AppState,
  FlatList,
  RefreshControl,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { useLocalSearchParams } from "expo-router";
import AppSafeAreaView from "@/components/ui/app-safe-area-view";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useGuardedRouter } from "@/src/lib/navigation";
import { useDeferredFocusEffect } from "@/src/lib/use-deferred-focus-effect";
import {
  getCachedMarketIndexConstituents,
  getLatestMarketIndexConstituents,
  MarketIndexConstituent,
} from "@/src/features/market/market-data";
import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { useShariahSymbols } from "@/src/features/market/shariah-symbols";
import { APP_COLORS } from "@/src/theme/colors";
import {
  BottomSheetBackdrop,
  BottomSheetModal,
  BottomSheetView,
} from "@/components/ui/app-bottom-sheet-modal";
import {
  getCachedSymbolQuote,
  getCachedSymbols,
  getLatestSymbolQuote,
  getLatestSymbols,
  getStrictLiveSymbolQuote,
  getStrictLiveSymbols,
  getSymbolQuoteFallback,
  PsxSymbol,
  SymbolQuote,
} from "@/src/features/trade/trade-data";

const STOCK_ROW_HEIGHT = 86;
const STOCK_ROW_SPACING = 8;
const STOCK_PAGE_SIZE = 20;
const MAX_CONCURRENT_QUOTE_REQUESTS = 6;
const SYMBOL_QUOTE_TIMEOUT_MS = 15_000;
const STOCKS_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
type StockShariahFilter = "all" | "shariah" | "nonShariah";
type StockSortMode = "az" | "weightHigh" | "weightLow" | "priceLow" | "priceHigh";

const STOCK_SHARIAH_FILTER_OPTIONS: {
  value: StockShariahFilter;
  label: string;
}[] = [
  { value: "all", label: "All Stocks" },
  { value: "shariah", label: "Shariah" },
  { value: "nonShariah", label: "Non-Shariah" },
];

const STOCK_SORT_OPTIONS: {
  value: StockSortMode;
  label: string;
}[] = [
  { value: "az", label: "A-Z" },
  { value: "weightHigh", label: "Weight High" },
  { value: "weightLow", label: "Weight Low" },
  { value: "priceLow", label: "Price: Low to High" },
  { value: "priceHigh", label: "Price: High to Low" },
];

function sortSymbolsAlphabetically(symbols: PsxSymbol[]): PsxSymbol[] {
  return [...symbols].sort((firstSymbol, secondSymbol) =>
    firstSymbol.symbol.localeCompare(secondSymbol.symbol)
  );
}

function StockFilterRowOption({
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

export default function StocksTabScreen() {
  const router = useGuardedRouter();
  const searchParams = useLocalSearchParams<{
    originTab?: string | string[];
  }>();
  const { isShariahCompliantSymbol } = useShariahSymbols();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { colorScheme } = useColorScheme();
  const isDarkMode = colorScheme === "dark";
  const inputPlaceholderTextColor = isDarkMode
    ? APP_COLORS.text.placeholderDark
    : APP_COLORS.text.placeholderLight;
  const routeOriginTab = React.useMemo(() => {
    const rawOriginTab = Array.isArray(searchParams.originTab)
      ? searchParams.originTab[0]
      : searchParams.originTab;
    return typeof rawOriginTab === "string" ? rawOriginTab.trim().toLowerCase() : "";
  }, [searchParams.originTab]);
  const shouldShowBackToMore = routeOriginTab === "more";

  const [symbols, setSymbols] = React.useState<PsxSymbol[]>([]);
  const [searchQuery, setSearchQuery] = React.useState("");
  const [shariahFilter, setShariahFilter] =
    React.useState<StockShariahFilter>("all");
  const [sortMode, setSortMode] = React.useState<StockSortMode>("az");
  const deferredSearchQuery = React.useDeferredValue(searchQuery);
  const [isBootstrapping, setIsBootstrapping] = React.useState(true);
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [quotesBySymbol, setQuotesBySymbol] = React.useState<Record<string, SymbolQuote>>(
    {}
  );
  const [weightsBySymbol, setWeightsBySymbol] = React.useState<Record<string, number>>(
    {}
  );
  const [visibleStockCount, setVisibleStockCount] = React.useState(
    STOCK_PAGE_SIZE
  );
  const stocksSkeletonRowCount = React.useMemo(
    () =>
      Math.max(
        5,
        Math.ceil(
          Math.max(windowHeight - insets.bottom - 240, 400) /
            (STOCK_ROW_HEIGHT + STOCK_ROW_SPACING)
        )
      ),
    [insets.bottom, windowHeight]
  );

  const quoteQueueRef = React.useRef<{ symbol: string; forceRefresh: boolean }[]>(
    []
  );
  const queuedSymbolsRef = React.useRef(new Set<string>());
  const inFlightSymbolsRef = React.useRef(new Set<string>());
  const hydratedSymbolsRef = React.useRef(new Set<string>());
  const prefetchSymbolsRef = React.useRef<string[]>([]);
  const shouldFetchLiveQuotesRef = React.useRef(true);
  const isMountedRef = React.useRef(false);
  const filterSheetRef = React.useRef<BottomSheetModal>(null);
  const filterSheetSnapPoints = React.useMemo(() => ["56%"], []);

  React.useEffect(() => {
    isMountedRef.current = true;
    const queuedSymbolsSet = queuedSymbolsRef.current;
    const inFlightSymbolsSet = inFlightSymbolsRef.current;
    const hydratedSymbolsSet = hydratedSymbolsRef.current;

    return () => {
      isMountedRef.current = false;
      quoteQueueRef.current = [];
      queuedSymbolsSet.clear();
      inFlightSymbolsSet.clear();
      hydratedSymbolsSet.clear();
    };
  }, []);

  const loadSymbols = React.useCallback(
    async (showLoader = false, forceLive = false) => {
      if (showLoader && isMountedRef.current) {
        setIsBootstrapping(true);
      }

      try {
        const cachedSymbols = await getCachedSymbols();
        const hasUsableCachedSymbols = cachedSymbols.length >= 200;
        if (cachedSymbols.length > 0 && isMountedRef.current) {
          setSymbols(sortSymbolsAlphabetically(cachedSymbols));
          if (showLoader && isMountedRef.current) {
            setIsBootstrapping(false);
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

        shouldFetchLiveQuotesRef.current = isMarketOpen;
        const shouldFetchLiveSymbols =
          forceLive || !hasUsableCachedSymbols || isMarketOpen;

        if (shouldFetchLiveSymbols) {
          const latestSymbols = forceLive
            ? await getStrictLiveSymbols()
            : await getLatestSymbols();
          if (isMountedRef.current) {
            setSymbols(sortSymbolsAlphabetically(latestSymbols));
          }
        }
      } catch {
        // Keep previously loaded symbols when live fetch fails.
      } finally {
        if (showLoader && isMountedRef.current) {
          setIsBootstrapping(false);
        }
      }
    },
    []
  );

  const loadIndexWeights = React.useCallback(async (forceLive = false) => {
    const mergeConstituentWeights = (
      groups: MarketIndexConstituent[][]
    ): Record<string, number> => {
      const nextMap: Record<string, number> = {};
      for (const items of groups) {
        for (const item of items) {
          const normalizedSymbol = item.symbol.trim().toUpperCase();
          if (normalizedSymbol.length === 0 || !Number.isFinite(item.idxWeightPct)) {
            continue;
          }
          const existing = nextMap[normalizedSymbol];
          if (existing === undefined || (existing === 0 && item.idxWeightPct > 0)) {
            nextMap[normalizedSymbol] = item.idxWeightPct;
          }
        }
      }
      return nextMap;
    };

    const seedQuotesFromConstituents = (
      groups: MarketIndexConstituent[][],
      asOf: string | null,
      source: "live" | "cache"
    ) => {
      if (!isMountedRef.current) {
        return;
      }

      const constituentBySymbol = new Map<string, MarketIndexConstituent>();
      for (const items of groups) {
        for (const item of items) {
          const sym = item.symbol.trim().toUpperCase();
          if (sym.length > 0 && item.current > 0 && !constituentBySymbol.has(sym)) {
            constituentBySymbol.set(sym, item);
          }
        }
      }

      if (constituentBySymbol.size === 0) {
        return;
      }

      setQuotesBySymbol((currentMap) => {
        let changed = false;
        const nextMap = { ...currentMap };
        for (const [sym, item] of constituentBySymbol) {
          const existing = nextMap[sym];
          if (
            existing &&
            existing.source === "live" &&
            !forceLive &&
            existing.lastPrice > 0
          ) {
            continue;
          }
          const prevClose = item.ldcp > 0 ? item.ldcp : item.current - item.change;
          const nextQuote: SymbolQuote = {
            symbol: sym,
            lastPrice: item.current,
            previousClose: prevClose > 0 ? prevClose : item.current,
            highPrice: Math.max(item.current, prevClose > 0 ? prevClose : item.current),
            lowPrice: Math.min(item.current, prevClose > 0 ? prevClose : item.current),
            change: item.change,
            changePct: item.changePct,
            lastVolume: item.volume,
            totalVolume: item.volume,
            asOf,
            source,
          };
          if (
            !existing ||
            existing.lastPrice !== nextQuote.lastPrice ||
            existing.change !== nextQuote.change ||
            existing.totalVolume !== nextQuote.totalVolume
          ) {
            nextMap[sym] = nextQuote;
            changed = true;
          }
        }
        return changed ? nextMap : currentMap;
      });
    };

    try {
      const [cachedKse100Snapshot, cachedAllShareSnapshot, cachedKmiAllSnapshot] =
        await Promise.all([
          getCachedMarketIndexConstituents("KSE100"),
          getCachedMarketIndexConstituents("ALLSHR"),
          getCachedMarketIndexConstituents("KMIALLSHR"),
        ]);

      const cachedGroups = [
        cachedKse100Snapshot?.items ?? [],
        cachedAllShareSnapshot?.items ?? [],
        cachedKmiAllSnapshot?.items ?? [],
      ];
      if (cachedGroups.some((items) => items.length > 0) && isMountedRef.current) {
        setWeightsBySymbol(mergeConstituentWeights(cachedGroups));
        seedQuotesFromConstituents(
          cachedGroups,
          cachedAllShareSnapshot?.asOf ?? cachedKse100Snapshot?.asOf ?? null,
          "cache"
        );
      }

      const [latestKse100Snapshot, latestAllShareSnapshot, latestKmiAllSnapshot] =
        await Promise.all([
          getLatestMarketIndexConstituents("KSE100", { forceLive }),
          getLatestMarketIndexConstituents("ALLSHR", { forceLive }),
          getLatestMarketIndexConstituents("KMIALLSHR", { forceLive }),
        ]);

      const latestGroups = [
        latestKse100Snapshot?.items ?? [],
        latestAllShareSnapshot?.items ?? [],
        latestKmiAllSnapshot?.items ?? [],
      ];
      if (latestGroups.some((items) => items.length > 0) && isMountedRef.current) {
        setWeightsBySymbol(mergeConstituentWeights(latestGroups));
        seedQuotesFromConstituents(
          latestGroups,
          latestAllShareSnapshot?.asOf ?? latestKse100Snapshot?.asOf ?? null,
          "live"
        );
      }
    } catch {
      // Keep previous map when refresh fails.
    }
  }, []);

  React.useEffect(() => {
    void Promise.all([loadSymbols(true), loadIndexWeights()]);
  }, [loadSymbols, loadIndexWeights]);

  const filteredSymbols = React.useMemo(() => {
    const normalizedQuery = deferredSearchQuery.trim().toLowerCase();
    let nextSymbols = symbols;

    if (normalizedQuery.length > 0) {
      nextSymbols = nextSymbols.filter((symbolItem) => {
        const symbolMatch = symbolItem.symbol.toLowerCase().includes(normalizedQuery);
        const nameMatch = symbolItem.name.toLowerCase().includes(normalizedQuery);
        const sectorMatch = symbolItem.sectorName
          .toLowerCase()
          .includes(normalizedQuery);
        return symbolMatch || nameMatch || sectorMatch;
      });
    }

    if (shariahFilter === "shariah") {
      nextSymbols = nextSymbols.filter((item) => isShariahCompliantSymbol(item.symbol));
    } else if (shariahFilter === "nonShariah") {
      nextSymbols = nextSymbols.filter((item) => !isShariahCompliantSymbol(item.symbol));
    }

    const sortedSymbols = [...nextSymbols];
    if (sortMode === "az") {
      sortedSymbols.sort((firstSymbol, secondSymbol) =>
        firstSymbol.symbol.localeCompare(secondSymbol.symbol)
      );
      return sortedSymbols;
    }

    if (sortMode === "priceLow" || sortMode === "priceHigh") {
      sortedSymbols.sort((firstSymbol, secondSymbol) => {
        const firstPrice = quotesBySymbol[firstSymbol.symbol]?.lastPrice;
        const secondPrice = quotesBySymbol[secondSymbol.symbol]?.lastPrice;
        const firstIsValid = Number.isFinite(firstPrice);
        const secondIsValid = Number.isFinite(secondPrice);

        if (!firstIsValid && !secondIsValid) {
          return firstSymbol.symbol.localeCompare(secondSymbol.symbol);
        }
        if (!firstIsValid) {
          return 1;
        }
        if (!secondIsValid) {
          return -1;
        }

        if (sortMode === "priceLow") {
          return firstPrice - secondPrice;
        }
        return secondPrice - firstPrice;
      });
      return sortedSymbols;
    }

    sortedSymbols.sort((firstSymbol, secondSymbol) => {
      const firstWeight = weightsBySymbol[firstSymbol.symbol];
      const secondWeight = weightsBySymbol[secondSymbol.symbol];

      const normalizedFirstWeight = Number.isFinite(firstWeight)
        ? firstWeight
        : sortMode === "weightLow"
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY;
      const normalizedSecondWeight = Number.isFinite(secondWeight)
        ? secondWeight
        : sortMode === "weightLow"
          ? Number.POSITIVE_INFINITY
          : Number.NEGATIVE_INFINITY;

      if (normalizedFirstWeight === normalizedSecondWeight) {
        return firstSymbol.symbol.localeCompare(secondSymbol.symbol);
      }

      if (sortMode === "weightLow") {
        return normalizedFirstWeight - normalizedSecondWeight;
      }

      return normalizedSecondWeight - normalizedFirstWeight;
    });

    return sortedSymbols;
  }, [
    deferredSearchQuery,
    isShariahCompliantSymbol,
    quotesBySymbol,
    shariahFilter,
    sortMode,
    symbols,
    weightsBySymbol,
  ]);

  React.useEffect(() => {
    setVisibleStockCount(STOCK_PAGE_SIZE);
  }, [deferredSearchQuery, shariahFilter, sortMode, symbols.length]);

  const hasActiveFilters = shariahFilter !== "all" || sortMode !== "az";

  const openFilterSheet = React.useCallback(() => {
    filterSheetRef.current?.present();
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

  const upsertQuote = React.useCallback((symbol: string, quote: SymbolQuote) => {
    if (!isMountedRef.current) {
      return;
    }

    setQuotesBySymbol((currentMap) => {
      const currentQuote = currentMap[symbol];
      if (
        currentQuote &&
        currentQuote.lastPrice === quote.lastPrice &&
        currentQuote.previousClose === quote.previousClose &&
        currentQuote.highPrice === quote.highPrice &&
        currentQuote.lowPrice === quote.lowPrice &&
        currentQuote.change === quote.change &&
        currentQuote.changePct === quote.changePct &&
        currentQuote.lastVolume === quote.lastVolume &&
        currentQuote.totalVolume === quote.totalVolume &&
        currentQuote.asOf === quote.asOf &&
        currentQuote.source === quote.source
      ) {
        return currentMap;
      }

      return {
        ...currentMap,
        [symbol]: quote,
      };
    });
  }, []);

  const loadQuoteForSymbol = React.useCallback(
    async (symbol: string, forceRefresh: boolean) => {
      const normalizedSymbol = symbol.trim().toUpperCase();
      if (normalizedSymbol.length === 0) {
        return;
      }

      if (!forceRefresh) {
        const cachedQuote = await getCachedSymbolQuote(normalizedSymbol);
        const hasUsableCachedQuote = Boolean(
          cachedQuote &&
            (cachedQuote.asOf !== null ||
              cachedQuote.lastPrice > 0 ||
              cachedQuote.previousClose > 0)
        );
        if (cachedQuote) {
          upsertQuote(normalizedSymbol, cachedQuote);
        }

        const shouldFetchLiveQuote =
          forceRefresh || shouldFetchLiveQuotesRef.current || !hasUsableCachedQuote;
        if (!shouldFetchLiveQuote) {
          hydratedSymbolsRef.current.add(normalizedSymbol);
          return;
        }
      }

      let timeoutId: ReturnType<typeof setTimeout> | null = null;
      const timeoutPromise = new Promise<SymbolQuote>((resolve) => {
        timeoutId = setTimeout(() => {
          resolve(getSymbolQuoteFallback(normalizedSymbol));
        }, SYMBOL_QUOTE_TIMEOUT_MS);
      });
      const latestQuote = await Promise.race([
        (forceRefresh
          ? getStrictLiveSymbolQuote(normalizedSymbol)
          : getLatestSymbolQuote(normalizedSymbol)
        ).catch(() => getSymbolQuoteFallback(normalizedSymbol)),
        timeoutPromise,
      ]);
      if (timeoutId) {
        clearTimeout(timeoutId);
      }

      upsertQuote(normalizedSymbol, latestQuote);

      hydratedSymbolsRef.current.add(normalizedSymbol);
    },
    [upsertQuote]
  );

  const processQuoteQueue = React.useCallback(() => {
    if (!isMountedRef.current) {
      return;
    }

    while (
      inFlightSymbolsRef.current.size < MAX_CONCURRENT_QUOTE_REQUESTS &&
      quoteQueueRef.current.length > 0
    ) {
      const nextItem = quoteQueueRef.current.shift();
      if (!nextItem) {
        return;
      }

      queuedSymbolsRef.current.delete(nextItem.symbol);

      if (
        !nextItem.forceRefresh &&
        (hydratedSymbolsRef.current.has(nextItem.symbol) ||
          inFlightSymbolsRef.current.has(nextItem.symbol))
      ) {
        continue;
      }

      if (inFlightSymbolsRef.current.has(nextItem.symbol)) {
        continue;
      }

      inFlightSymbolsRef.current.add(nextItem.symbol);
      void loadQuoteForSymbol(nextItem.symbol, nextItem.forceRefresh).finally(() => {
        inFlightSymbolsRef.current.delete(nextItem.symbol);
        if (isMountedRef.current) {
          processQuoteQueue();
        }
      });
    }
  }, [loadQuoteForSymbol]);

  const enqueueQuoteLoads = React.useCallback(
    (symbolsToLoad: string[], forceRefresh = false) => {
      for (const rawSymbol of symbolsToLoad) {
        const symbol = rawSymbol.trim().toUpperCase();
        if (symbol.length === 0) {
          continue;
        }

        if (
          !forceRefresh &&
          (hydratedSymbolsRef.current.has(symbol) ||
            inFlightSymbolsRef.current.has(symbol) ||
            queuedSymbolsRef.current.has(symbol))
        ) {
          continue;
        }

        if (forceRefresh && inFlightSymbolsRef.current.has(symbol)) {
          continue;
        }

        if (queuedSymbolsRef.current.has(symbol)) {
          continue;
        }

        quoteQueueRef.current.push({ symbol, forceRefresh });
        queuedSymbolsRef.current.add(symbol);
      }

      if (quoteQueueRef.current.length > 0) {
        processQuoteQueue();
      }
    },
    [processQuoteQueue]
  );

  const refreshStocksLive = React.useCallback(
    async (forceLive = false) => {
      await Promise.all([loadSymbols(false, forceLive), loadIndexWeights(forceLive)]);
      if (!isMountedRef.current) {
        return;
      }
      hydratedSymbolsRef.current.clear();
      quoteQueueRef.current = [];
      queuedSymbolsRef.current.clear();
      inFlightSymbolsRef.current.clear();
      enqueueQuoteLoads(
        prefetchSymbolsRef.current,
        forceLive || shouldFetchLiveQuotesRef.current
      );
    },
    [enqueueQuoteLoads, loadIndexWeights, loadSymbols]
  );

  useDeferredFocusEffect(
    React.useCallback(() => {
      void refreshStocksLive();
    }, [refreshStocksLive]),
    { delayMs: 350, minIntervalMs: 20_000 }
  );

  React.useEffect(() => {
    const intervalId = setInterval(() => {
      void refreshStocksLive();
    }, STOCKS_REFRESH_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
    };
  }, [refreshStocksLive]);

  React.useEffect(() => {
    const appStateSubscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        void refreshStocksLive();
      }
    });

    return () => {
      appStateSubscription.remove();
    };
  }, [refreshStocksLive]);

  const visibleSymbols = React.useMemo(
    () => filteredSymbols.slice(0, visibleStockCount),
    [filteredSymbols, visibleStockCount]
  );

  const quotePrefetchSymbols = React.useMemo(
    () => visibleSymbols.map((item) => item.symbol),
    [visibleSymbols]
  );

  React.useEffect(() => {
    prefetchSymbolsRef.current = quotePrefetchSymbols;
    enqueueQuoteLoads(quotePrefetchSymbols);
  }, [enqueueQuoteLoads, quotePrefetchSymbols]);

  const handleOpenStockDetail = React.useCallback(
    (symbol: string) => {
      router.push({
        pathname: "/stock-detail",
        params: {
          symbol: symbol.trim().toUpperCase(),
          origin: "stocks",
        },
      });
    },
    [router]
  );
  const handleBackToMore = React.useCallback(() => {
    router.replace("/(tabs)/more");
  }, [router]);

  const renderItem = React.useCallback(
    ({ item }: { item: PsxSymbol }) => {
      const quote = quotesBySymbol[item.symbol];
      return (
        <StockConstituentCard
          symbol={item.symbol}
          name={item.name}
          weightPct={weightsBySymbol[item.symbol]}
          price={quote?.lastPrice}
          change={quote?.change}
          changePct={quote?.changePct}
          volume={quote?.totalVolume ?? quote?.lastVolume}
          isShariahCompliant={isShariahCompliantSymbol(item.symbol)}
          isQuoteReady={Boolean(quote)}
          onPress={handleOpenStockDetail}
        />
      );
    },
    [
      handleOpenStockDetail,
      isShariahCompliantSymbol,
      quotesBySymbol,
      weightsBySymbol,
    ]
  );
  const keyExtractor = React.useCallback((item: PsxSymbol) => item.symbol, []);

  const handlePullToRefresh = React.useCallback(async () => {
    if (!isMountedRef.current) {
      return;
    }
    setIsRefreshing(true);
    try {
      await refreshStocksLive(true);
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, [refreshStocksLive]);

  const hasMoreStocks = visibleStockCount < filteredSymbols.length;

  const handleLoadMoreStocks = React.useCallback(() => {
    if (!hasMoreStocks) {
      return;
    }

    setVisibleStockCount((currentCount) => {
      return Math.min(filteredSymbols.length, currentCount + STOCK_PAGE_SIZE);
    });
  }, [filteredSymbols.length, hasMoreStocks]);

  const listHeader = React.useMemo(
    () => (
      <View className="pb-4">
        {shouldShowBackToMore ? (
          <View className="mb-1 flex-row items-center">
            <AppBackIconButton onPress={handleBackToMore} />
          </View>
        ) : null}

        <Text className="text-3xl font-extrabold text-app-text dark:text-app-textDark">
          Stocks
        </Text>
        <Text className="mt-1 text-sm font-semibold text-app-text dark:text-app-textDark">
          All PSX stocks with index weights, volume and live move
        </Text>

        <View className="mt-3 flex-row items-center gap-2">
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search by symbol, company, or sector"
            placeholderTextColor={inputPlaceholderTextColor}
            autoCorrect={false}
            autoCapitalize="characters"
            className="flex-1 rounded-2xl border border-app-highlight bg-brand-white px-4 py-3 text-sm font-semibold text-app-text dark:border-app-highlightDark dark:bg-transparent dark:text-app-textDark"
          />
          <TouchableOpacity
            activeOpacity={0.88}
            onPress={openFilterSheet}
            className="h-[48px] w-[48px] items-center justify-center rounded-2xl border border-app-highlight/25 bg-app-highlight/8 dark:border-app-highlightDark/25 dark:bg-brand-white/10"
          >
            <MaterialCommunityIcons
              name={hasActiveFilters ? "filter-check-outline" : "filter-variant"}
              size={22}
              color={isDarkMode ? APP_COLORS.brand.white : APP_COLORS.brand.purple}
            />
          </TouchableOpacity>
        </View>
      </View>
    ),
    [
      handleBackToMore,
      hasActiveFilters,
      inputPlaceholderTextColor,
      isDarkMode,
      openFilterSheet,
      searchQuery,
      shouldShowBackToMore,
    ]
  );

  const emptyState = React.useMemo(
    () => (
      <View
        className="flex-1 px-1 pb-8 pt-4"
        style={
          isBootstrapping
            ? { minHeight: Math.max(windowHeight - insets.bottom - 220, 460) }
            : undefined
        }
      >
        {isBootstrapping ? (
          <View key="stocks-bootstrapping" className="gap-2">
            {Array.from({ length: stocksSkeletonRowCount }).map((_, index) => (
              <StockConstituentCardSkeleton key={`stock-row-skeleton-${index}`} />
            ))}
          </View>
        ) : symbols.length === 0 ? (
          <View
            key="stocks-empty"
            className="items-center justify-center px-4 pt-6"
          >
            <Text className="text-base font-bold text-app-text dark:text-app-textDark">
              No stocks available
            </Text>
            <Text className="mt-1 text-sm font-semibold text-app-text dark:text-app-textDark">
              Pull down to retry loading symbols.
            </Text>
          </View>
        ) : (
          <View
            key="stocks-no-match"
            className="items-center justify-center px-4 pt-6"
          >
            <Text className="text-base font-bold text-app-text dark:text-app-textDark">
              No match found
            </Text>
            <Text className="mt-1 text-sm font-semibold text-app-text dark:text-app-textDark">
              Try another symbol, company, or sector keyword.
            </Text>
          </View>
        )}
      </View>
    ),
    [insets.bottom, isBootstrapping, stocksSkeletonRowCount, symbols.length, windowHeight]
  );

  const listFooter = React.useMemo(() => {
    if (filteredSymbols.length === 0) {
      return undefined;
    }

    if (!hasMoreStocks) {
      return (
        <View className="items-center py-3">
          <Text className="text-[11px] font-semibold uppercase tracking-wide text-text-light dark:text-text-dark">
            End of list
          </Text>
        </View>
      );
    }

    return (
      <View className="items-center py-3">
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={handleLoadMoreStocks}
                    className="rounded-2xl border border-app-highlight/25 bg-app-highlight/8 px-5 py-3 dark:border-app-highlightDark/25 dark:bg-brand-white/10"
                  >
                  <Text className="text-sm font-bold text-app-highlight dark:text-app-highlightDark">
            {`Load More (${Math.min(STOCK_PAGE_SIZE, filteredSymbols.length - visibleStockCount)})`}
                  </Text>
                </TouchableOpacity>
              </View>
    );
  }, [
    filteredSymbols.length,
    handleLoadMoreStocks,
    hasMoreStocks,
    visibleStockCount,
  ]);

  return (
    <AppSafeAreaView
      edges={["top", "left", "right"]}
      className="flex-1 bg-app-bg dark:bg-app-bgDark"
    >
      <FlatList
        data={visibleSymbols}
        keyExtractor={keyExtractor}
        renderItem={renderItem}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={emptyState}
        ListFooterComponent={listFooter}
        ItemSeparatorComponent={() => <View style={{ height: STOCK_ROW_SPACING }} />}
        contentContainerStyle={{
          paddingTop: 14,
          paddingHorizontal: 20,
          paddingBottom: insets.bottom + 24,
          flexGrow: visibleSymbols.length === 0 ? 1 : 0,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        initialNumToRender={16}
        maxToRenderPerBatch={16}
        windowSize={9}
        updateCellsBatchingPeriod={30}
        removeClippedSubviews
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
      />

      <BottomSheetModal
        ref={filterSheetRef}
        snapPoints={filterSheetSnapPoints}
        enableDynamicSizing={false}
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
            Sort & Filter
          </Text>

          <View className="mt-4 rounded-2xl bg-brand-white p-4 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/12 dark:bg-brand-white/10">
            <Text className="text-[11px] font-bold uppercase tracking-wide text-app-text dark:text-app-textDark">
              Filter By Compliance (select one)
            </Text>
            <View className="mt-2 gap-2">
              {STOCK_SHARIAH_FILTER_OPTIONS.map((option) => (
                <StockFilterRowOption
                  key={option.value}
                  label={option.label}
                  selected={shariahFilter === option.value}
                  onPress={() => setShariahFilter(option.value)}
                />
              ))}
            </View>

            <Text className="mt-4 text-[11px] font-bold uppercase tracking-wide text-app-text dark:text-app-textDark">
              Sort By (select one)
            </Text>
            <View className="mt-2 gap-2">
              {STOCK_SORT_OPTIONS.map((option) => (
                <StockFilterRowOption
                  key={option.value}
                  label={option.label}
                  selected={sortMode === option.value}
                  onPress={() => setSortMode(option.value)}
                />
              ))}
            </View>

            <Text className="mt-3 text-[10px] font-semibold text-app-text dark:text-app-textDark">
              Weight source: KSE100 (primary), ALLSHR & KMIALLSHR (all stocks).
            </Text>
          </View>
        </BottomSheetView>
      </BottomSheetModal>
    </AppSafeAreaView>
  );
}
