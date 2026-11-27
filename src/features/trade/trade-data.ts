import * as FileSystem from "expo-file-system/legacy";
import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { shouldFetchLiveFromDelayedFeed } from "@/src/features/market/market-status";
import {
  getCachedEodRows as getSharedCachedEodRows,
  getCachedIntradayRows as getSharedCachedIntradayRows,
  getLatestEodRows as getSharedLatestEodRows,
  getLatestIntradayRows as getSharedLatestIntradayRows,
  normalizeIntradayRows,
  type EodRow,
  type IntradayRow,
} from "@/src/features/trade/psx-timeseries-store";
import { clearMemoryCache, getMemoryCache, setMemoryCache } from "@/src/lib/memory-cache";
import {
  fetchPsxHtmlQuoteFallback,
  fetchPsxSymbolsPayload,
  getCachedConstituentQuote,
  type ParsedConstituentQuoteItem,
} from "@/src/lib/psx-client";

export const PSX_SYMBOLS_ENDPOINT = "https://dps.psx.com.pk/symbols";
export const PSX_INTRADAY_ENDPOINT_BASE = "https://dps.psx.com.pk/timeseries/int";
export const PSX_EOD_ENDPOINT_BASE = "https://dps.psx.com.pk/timeseries/eod";

const SYMBOLS_CACHE_FILE_URI = FileSystem.documentDirectory
  ? `${FileSystem.documentDirectory}psx-symbols-cache.json`
  : null;

const SYMBOLS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SYMBOLS_MEMORY_TTL_MS = 60 * 60 * 1000;
const LIVE_QUOTE_MEMORY_TTL_MS = 60 * 1000;
const CACHED_QUOTE_MEMORY_TTL_MS = 15 * 1000;

export type PsxSymbol = {
  symbol: string;
  name: string;
  sectorName: string;
  isETF: boolean;
  isDebt: boolean;
};

export type SymbolQuote = {
  symbol: string;
  lastPrice: number;
  previousClose: number;
  highPrice: number;
  lowPrice: number;
  change: number;
  changePct: number;
  lastVolume: number;
  totalVolume: number;
  asOf: string | null;
  source: "live" | "cache" | "fallback";
};

type SymbolsCacheSnapshot = {
  updatedAt: string;
  symbols: PsxSymbol[];
};

const QUOTE_CACHE_VERSION = 2;
const MAX_CLOSED_MARKET_CACHE_AGE_MS = 72 * 60 * 60 * 1000;

type IntradayCacheSnapshot = {
  cacheVersion?: number;
  updatedAt: string;
  rows: IntradayRow[];
};

type RawSymbol = Partial<{
  symbol: unknown;
  name: unknown;
  sectorName: unknown;
  isETF: unknown;
  isDebt: unknown;
}>;

let inFlightSymbolsPromise: Promise<PsxSymbol[]> | null = null;

export function resetTradeDataForTests(): void {
  inFlightSymbolsPromise = null;
  clearMemoryCache("trade-data");
}

function sanitizeSymbol(rawSymbol: RawSymbol): PsxSymbol | null {
  if (typeof rawSymbol.symbol !== "string" || rawSymbol.symbol.trim().length === 0) {
    return null;
  }

  const symbol = rawSymbol.symbol.trim().toUpperCase();
  const name = typeof rawSymbol.name === "string" ? rawSymbol.name.trim() : symbol;
  const sectorName =
    typeof rawSymbol.sectorName === "string" && rawSymbol.sectorName.trim().length > 0
      ? rawSymbol.sectorName.trim()
      : "UNKNOWN";

  return {
    symbol,
    name,
    sectorName,
    isETF: rawSymbol.isETF === true,
    isDebt: rawSymbol.isDebt === true,
  };
}

function uniqueSymbols(symbols: PsxSymbol[]): PsxSymbol[] {
  const mapBySymbol = new Map<string, PsxSymbol>();
  for (const symbolItem of symbols) {
    if (!mapBySymbol.has(symbolItem.symbol)) {
      mapBySymbol.set(symbolItem.symbol, symbolItem);
    }
  }

  return Array.from(mapBySymbol.values()).sort((firstSymbol, secondSymbol) =>
    firstSymbol.symbol.localeCompare(secondSymbol.symbol)
  );
}

async function readSymbolsSnapshotFromCache(): Promise<{
  symbols: PsxSymbol[];
  updatedAtMs: number;
} | null> {
  if (!SYMBOLS_CACHE_FILE_URI) {
    return null;
  }

  try {
    const rawSnapshot = await FileSystem.readAsStringAsync(SYMBOLS_CACHE_FILE_URI);
    const parsedSnapshot = JSON.parse(rawSnapshot) as Partial<SymbolsCacheSnapshot>;
    if (!Array.isArray(parsedSnapshot.symbols)) {
      return null;
    }

    const sanitizedSymbols = parsedSnapshot.symbols
      .map((rawSymbol) => sanitizeSymbol(rawSymbol))
      .filter((symbolItem): symbolItem is PsxSymbol => symbolItem !== null);

    if (sanitizedSymbols.length === 0) {
      return null;
    }

    const parsedUpdatedAt =
      typeof parsedSnapshot.updatedAt === "string"
        ? Date.parse(parsedSnapshot.updatedAt)
        : NaN;

    return {
      symbols: uniqueSymbols(sanitizedSymbols),
      updatedAtMs: Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : 0,
    };
  } catch {
    return null;
  }
}

async function readSymbolsFromCache(): Promise<PsxSymbol[] | null> {
  const snapshot = await readSymbolsSnapshotFromCache();
  return snapshot ? snapshot.symbols : null;
}

async function writeSymbolsToCache(symbols: PsxSymbol[]): Promise<void> {
  if (!SYMBOLS_CACHE_FILE_URI || symbols.length === 0) {
    return;
  }

  const snapshot: SymbolsCacheSnapshot = {
    updatedAt: new Date().toISOString(),
    symbols,
  };

  try {
    await FileSystem.writeAsStringAsync(
      SYMBOLS_CACHE_FILE_URI,
      JSON.stringify(snapshot)
    );
  } catch {
    // Ignore symbol cache write errors in favor of keeping UI responsive.
  }
}

async function fetchSymbolsFromApi(): Promise<PsxSymbol[]> {
  if (inFlightSymbolsPromise) {
    return inFlightSymbolsPromise;
  }

  inFlightSymbolsPromise = (async () => {
    const payload = await fetchPsxSymbolsPayload();
    const cachedSymbols = await readSymbolsFromCache();
    const cachedSectorBySymbol = new Map(
      (cachedSymbols ?? []).map((item) => [item.symbol, item.sectorName])
    );

    const sanitizedSymbols = payload
      .map((rawSymbol) => sanitizeSymbol(rawSymbol as RawSymbol))
      .filter((symbolItem): symbolItem is PsxSymbol => symbolItem !== null)
      .map((symbolItem) => {
        if (
          (symbolItem.sectorName === "EQUITY" || symbolItem.sectorName === "UNKNOWN") &&
          cachedSectorBySymbol.has(symbolItem.symbol)
        ) {
          const cachedSector = cachedSectorBySymbol.get(symbolItem.symbol);
          if (cachedSector && cachedSector !== "UNKNOWN") {
            return {
              ...symbolItem,
              sectorName: cachedSector,
            };
          }
        }
        return symbolItem;
      });

    if (sanitizedSymbols.length === 0) {
      throw new Error("Symbol API returned no valid symbols");
    }

    return uniqueSymbols(sanitizedSymbols);
  })();

  try {
    return await inFlightSymbolsPromise;
  } finally {
    inFlightSymbolsPromise = null;
  }
}

function getLegacyIntradayCacheFileUri(symbol: string): string | null {
  if (!FileSystem.documentDirectory) {
    return null;
  }

  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }

  return `${FileSystem.documentDirectory}psx-int-${normalizedSymbol}.json`;
}

function getDayKeyFromEpochSeconds(timestamp: number): number {
  return Math.floor(timestamp / 86_400);
}

function getPreviousCloseFromIntradayRows(rows: IntradayRow[]): number | null {
  if (rows.length < 2) {
    return null;
  }

  const latestDayKey = getDayKeyFromEpochSeconds(rows[0][0]);
  for (let index = 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (!row) {
      continue;
    }

    const rowDayKey = getDayKeyFromEpochSeconds(row[0]);
    if (rowDayKey < latestDayKey && Number.isFinite(row[1]) && row[1] > 0) {
      return row[1];
    }
  }

  return null;
}

function getPreviousCloseFromEodRows(
  rows: EodRow[],
  latestIntradayTimestamp: number
): number | null {
  if (rows.length === 0) {
    return null;
  }

  const latestIntradayDayKey = getDayKeyFromEpochSeconds(latestIntradayTimestamp);
  for (const row of rows) {
    const rowDayKey = getDayKeyFromEpochSeconds(row[0]);
    if (rowDayKey < latestIntradayDayKey && Number.isFinite(row[1]) && row[1] > 0) {
      return row[1];
    }
  }

  return null;
}

function deriveQuoteFromRows(
  symbol: string,
  rows: IntradayRow[],
  source: SymbolQuote["source"],
  previousCloseOverride: number | null = null
): SymbolQuote | null {
  if (rows.length === 0) {
    return null;
  }

  const latestRow = rows[0];
  const latestDayKey = getDayKeyFromEpochSeconds(latestRow[0]);
  const latestDayRows = rows.filter(
    (row) => getDayKeyFromEpochSeconds(row[0]) === latestDayKey
  );
  const effectiveTodayRows = latestDayRows.length > 0 ? latestDayRows : [latestRow];

  const previousRow = rows[1] ?? latestRow;
  const lastPrice = latestRow[1];
  const previousPrice =
    typeof previousCloseOverride === "number" &&
    Number.isFinite(previousCloseOverride) &&
    previousCloseOverride > 0
      ? previousCloseOverride
      : getPreviousCloseFromIntradayRows(rows) ?? previousRow[1];
  const highPrice = effectiveTodayRows.reduce(
    (currentHigh, row) => (row[1] > currentHigh ? row[1] : currentHigh),
    effectiveTodayRows[0][1]
  );
  const lowPrice = effectiveTodayRows.reduce(
    (currentLow, row) => (row[1] < currentLow ? row[1] : currentLow),
    effectiveTodayRows[0][1]
  );
  const totalVolume = effectiveTodayRows.reduce(
    (runningTotal, row) => runningTotal + Math.max(0, row[2]),
    0
  );
  const change = lastPrice - previousPrice;
  const changePct = previousPrice === 0 ? 0 : (change / previousPrice) * 100;

  return {
    symbol: symbol.trim().toUpperCase(),
    lastPrice,
    previousClose: previousPrice,
    highPrice,
    lowPrice,
    change,
    changePct,
    lastVolume: latestRow[2],
    totalVolume,
    asOf: new Date(latestRow[0] * 1000).toISOString(),
    source,
  };
}

export function deriveSymbolQuoteFromConstituent(
  item: ParsedConstituentQuoteItem,
  source: SymbolQuote["source"] = "live"
): SymbolQuote {
  const prevClose = item.ldcp > 0 ? item.ldcp : item.current - item.change;
  const normalizedPrevClose = prevClose > 0 ? prevClose : item.current;
  const change =
    item.change !== 0 || item.current === normalizedPrevClose
      ? item.change
      : item.current - normalizedPrevClose;
  const changePct =
    item.changePct !== 0 || normalizedPrevClose === 0
      ? item.changePct
      : (change / normalizedPrevClose) * 100;

  return {
    symbol: item.symbol.trim().toUpperCase(),
    lastPrice: item.current,
    previousClose: normalizedPrevClose,
    highPrice: Math.max(item.high > 0 ? item.high : item.current, item.current),
    lowPrice:
      item.low > 0 ? Math.min(item.low, item.current) : Math.min(item.current, normalizedPrevClose),
    change,
    changePct,
    lastVolume: item.volume,
    totalVolume: item.volume,
    asOf:
      item.asOfEpochSec > 0
        ? new Date(item.asOfEpochSec * 1000).toISOString()
        : new Date().toISOString(),
    source,
  };
}

async function readLegacyIntradayRowsFromCache(symbol: string): Promise<IntradayRow[] | null> {
  const cacheFileUri = getLegacyIntradayCacheFileUri(symbol);
  if (!cacheFileUri) {
    return null;
  }

  try {
    const rawSnapshot = await FileSystem.readAsStringAsync(cacheFileUri);
    const parsedSnapshot = JSON.parse(rawSnapshot) as Partial<IntradayCacheSnapshot>;
    if (parsedSnapshot.cacheVersion !== QUOTE_CACHE_VERSION) {
      return null;
    }
    const rows = normalizeIntradayRows(parsedSnapshot.rows);
    return rows.length > 0 ? rows : null;
  } catch {
    return null;
  }
}

async function shouldUseCachedQuote(options: {
  asOf: string | null;
  hasUsableCache: boolean;
  forceLive?: boolean;
}): Promise<boolean> {
  const { asOf, hasUsableCache, forceLive = false } = options;
  if (forceLive || !hasUsableCache) {
    return false;
  }

  try {
    const cachedMarketStatus = await getCachedDpsMarketStatus();
    if (cachedMarketStatus.uiStatus !== "OPEN") {
      if (!asOf) {
        return false;
      }
      const asOfMs = new Date(asOf).getTime();
      if (!Number.isFinite(asOfMs)) {
        return false;
      }
      const ageMs = Date.now() - asOfMs;
      return ageMs >= 0 && ageMs <= MAX_CLOSED_MARKET_CACHE_AGE_MS;
    }

    return !shouldFetchLiveFromDelayedFeed({
      asOf,
      marketUiStatus: cachedMarketStatus.uiStatus,
      hasUsableCache,
      forceLive,
    });
  } catch {
    return false;
  }
}

export async function getCachedSymbols(): Promise<PsxSymbol[]> {
  const symbols = await readSymbolsFromCache();
  return symbols ?? [];
}

export async function getLatestSymbols(options?: {
  forceLive?: boolean;
}): Promise<PsxSymbol[]> {
  const forceLive = options?.forceLive === true;
  if (!forceLive) {
    const memoryCached = getMemoryCache<PsxSymbol[]>(
      "trade-data",
      "symbols",
      SYMBOLS_MEMORY_TTL_MS
    );
    if (memoryCached && memoryCached.length >= 200) {
      return memoryCached;
    }

    const diskSnapshot = await readSymbolsSnapshotFromCache();
    if (
      diskSnapshot &&
      diskSnapshot.symbols.length >= 200 &&
      diskSnapshot.updatedAtMs > 0 &&
      Date.now() - diskSnapshot.updatedAtMs < SYMBOLS_CACHE_TTL_MS
    ) {
      setMemoryCache("trade-data", "symbols", diskSnapshot.symbols);
      return diskSnapshot.symbols;
    }
  }

  try {
    const liveSymbols = await fetchSymbolsFromApi();
    await writeSymbolsToCache(liveSymbols);
    setMemoryCache("trade-data", "symbols", liveSymbols);
    return liveSymbols;
  } catch {
    return getCachedSymbols();
  }
}

export async function getStrictLiveSymbols(): Promise<PsxSymbol[]> {
  const liveSymbols = await fetchSymbolsFromApi();
  await writeSymbolsToCache(liveSymbols);
  setMemoryCache("trade-data", "symbols", liveSymbols);
  return liveSymbols;
}

export function getSymbolQuoteFallback(symbol: string): SymbolQuote {
  return {
    symbol: symbol.trim().toUpperCase(),
    lastPrice: 0,
    previousClose: 0,
    highPrice: 0,
    lowPrice: 0,
    change: 0,
    changePct: 0,
    lastVolume: 0,
    totalVolume: 0,
    asOf: null,
    source: "fallback",
  };
}

export async function getCachedSymbolQuote(symbol: string): Promise<SymbolQuote | null> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }

  const memoryKey = `quote:${normalizedSymbol}`;
  const cached = getMemoryCache<SymbolQuote>(
    "trade-data",
    memoryKey,
    CACHED_QUOTE_MEMORY_TTL_MS
  );
  if (cached) {
    return cached;
  }

  const [sharedIntradayRows, eodRows] = await Promise.all([
    getSharedCachedIntradayRows(normalizedSymbol),
    getSharedCachedEodRows(normalizedSymbol),
  ]);
  const rows =
    sharedIntradayRows.length > 0
      ? sharedIntradayRows
      : await readLegacyIntradayRowsFromCache(normalizedSymbol);
  if (!rows || rows.length === 0) {
    return null;
  }

  const previousClose =
    getPreviousCloseFromIntradayRows(rows) ??
    getPreviousCloseFromEodRows(eodRows, rows[0][0]);

  const quote = deriveQuoteFromRows(normalizedSymbol, rows, "cache", previousClose);
  if (quote) {
    setMemoryCache("trade-data", memoryKey, quote);
  }
  return quote;
}

function deriveQuoteFromHtmlFallback(
  symbol: string,
  fallback: {
    lastPrice: number;
    previousClose: number;
    highPrice: number;
    lowPrice: number;
    volume: number;
    asOfEpochSec: number;
  }
): SymbolQuote {
  const previousPrice =
    fallback.previousClose > 0 ? fallback.previousClose : fallback.lastPrice;
  const change = fallback.lastPrice - previousPrice;
  const changePct = previousPrice === 0 ? 0 : (change / previousPrice) * 100;

  return {
    symbol: symbol.trim().toUpperCase(),
    lastPrice: fallback.lastPrice,
    previousClose: previousPrice,
    highPrice: Math.max(fallback.highPrice, fallback.lastPrice),
    lowPrice:
      fallback.lowPrice > 0
        ? Math.min(fallback.lowPrice, fallback.lastPrice)
        : fallback.lastPrice,
    change,
    changePct,
    lastVolume: fallback.volume,
    totalVolume: fallback.volume,
    asOf: new Date(fallback.asOfEpochSec * 1000).toISOString(),
    source: "live",
  };
}

async function resolvePreviousCloseForIntraday(
  normalizedSymbol: string,
  liveRows: IntradayRow[],
  forceLive: boolean
): Promise<number | null> {
  const fromIntraday = getPreviousCloseFromIntradayRows(liveRows);
  if (fromIntraday !== null) {
    return fromIntraday;
  }

  const cachedEodRows = await getSharedCachedEodRows(normalizedSymbol);
  const fromCachedEod = getPreviousCloseFromEodRows(cachedEodRows, liveRows[0][0]);
  if (fromCachedEod !== null) {
    return fromCachedEod;
  }

  const liveEodRows = await getSharedLatestEodRows(normalizedSymbol, {
    forceLive,
  }).catch(() => [] as EodRow[]);
  return getPreviousCloseFromEodRows(liveEodRows, liveRows[0][0]);
}

export async function getLatestSymbolQuote(
  symbol: string,
  options?: {
    forceLive?: boolean;
    preferBulkConstituents?: boolean;
  }
): Promise<SymbolQuote> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return getSymbolQuoteFallback(symbol);
  }

  const forceLive = options?.forceLive === true;
  const memoryKey = `live-quote:${normalizedSymbol}`;
  if (!forceLive) {
    const memoryCached = getMemoryCache<SymbolQuote>(
      "trade-data",
      memoryKey,
      LIVE_QUOTE_MEMORY_TTL_MS
    );
    if (memoryCached) {
      return memoryCached;
    }
  }

  const cachedQuote = await getCachedSymbolQuote(normalizedSymbol);
  const hasUsableCachedQuote = Boolean(
    cachedQuote &&
      (cachedQuote.asOf !== null ||
        cachedQuote.lastPrice > 0 ||
        cachedQuote.previousClose > 0)
  );
  const shouldReturnCachedQuote = await shouldUseCachedQuote({
    asOf: cachedQuote?.asOf ?? null,
    hasUsableCache: hasUsableCachedQuote,
    forceLive,
  });
  if (shouldReturnCachedQuote && cachedQuote) {
    return cachedQuote;
  }

  if (!forceLive && options?.preferBulkConstituents === true) {
    const bulkItem = getCachedConstituentQuote(normalizedSymbol);
    if (bulkItem) {
      const bulkQuote = deriveSymbolQuoteFromConstituent(bulkItem, "live");
      setMemoryCache("trade-data", memoryKey, bulkQuote);
      return bulkQuote;
    }
  }

  try {
    const liveRows = await getSharedLatestIntradayRows(normalizedSymbol, { forceLive });
    const previousClose = await resolvePreviousCloseForIntraday(
      normalizedSymbol,
      liveRows,
      forceLive
    );

    const liveQuote = deriveQuoteFromRows(
      normalizedSymbol,
      liveRows,
      "live",
      previousClose ?? 0
    );
    if (!liveQuote) {
      throw new Error(`Unable to derive intraday quote for ${normalizedSymbol}`);
    }

    setMemoryCache("trade-data", memoryKey, liveQuote);
    setMemoryCache("trade-data", `quote:${normalizedSymbol}`, {
      ...liveQuote,
      source: "cache",
    });
    return liveQuote;
  } catch {
    try {
      const htmlFallback = await fetchPsxHtmlQuoteFallback(normalizedSymbol);
      if (htmlFallback && htmlFallback.lastPrice > 0) {
        const htmlQuote = deriveQuoteFromHtmlFallback(
          normalizedSymbol,
          htmlFallback
        );
        setMemoryCache("trade-data", memoryKey, htmlQuote);
        return htmlQuote;
      }
    } catch {
      // Fall through to cached quote fallback.
    }

    if (cachedQuote) {
      return cachedQuote;
    }

    return getSymbolQuoteFallback(symbol);
  }
}

export async function getStrictLiveSymbolQuote(symbol: string): Promise<SymbolQuote> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return getSymbolQuoteFallback(symbol);
  }

  try {
    const liveRows = await getSharedLatestIntradayRows(normalizedSymbol, {
      forceLive: true,
    });
    const previousClose = await resolvePreviousCloseForIntraday(
      normalizedSymbol,
      liveRows,
      true
    );

    const liveQuote = deriveQuoteFromRows(
      normalizedSymbol,
      liveRows,
      "live",
      previousClose
    );
    if (!liveQuote) {
      throw new Error(`Unable to derive live quote for ${normalizedSymbol}`);
    }

    setMemoryCache("trade-data", `live-quote:${normalizedSymbol}`, liveQuote);
    return liveQuote;
  } catch (error) {
    const htmlFallback = await fetchPsxHtmlQuoteFallback(normalizedSymbol);
    if (htmlFallback && htmlFallback.lastPrice > 0) {
      return deriveQuoteFromHtmlFallback(normalizedSymbol, htmlFallback);
    }
    throw error;
  }
}
