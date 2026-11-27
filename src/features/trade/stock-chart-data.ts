import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { shouldFetchLiveFromDelayedFeed } from "@/src/features/market/market-status";
import {
  getCachedEodRows,
  getCachedIntradayRows,
  getLatestEodRows,
  getLatestIntradayRows,
  getMemoryEodRows,
  getMemoryIntradayRows,
  resetTimeseriesStoreForTests,
  type EodRow,
  type IntradayRow,
} from "@/src/features/trade/psx-timeseries-store";

export type StockChartRange = "1D" | "1M" | "6M" | "YTD" | "1Y" | "3Y" | "5Y";

export type StockChartPoint = {
  timestamp: number;
  price: number;
};

export type StockChartSeries = {
  range: StockChartRange;
  points: StockChartPoint[];
  asOf: string | null;
  source: "live" | "cache" | "fallback";
};

const FRESH_LIVE_ROWS_TTL_MS = 60 * 1000;

export function resetStockChartMemoryCacheForTests(): void {
  resetTimeseriesStoreForTests();
}

async function shouldUseCachedChartSeries(options: {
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
      return hasUsableCache && asOf !== null;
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

function downsamplePoints(points: StockChartPoint[], maxPoints = 180): StockChartPoint[] {
  if (points.length <= maxPoints) {
    return points;
  }

  const step = Math.ceil(points.length / maxPoints);
  const sampledPoints: StockChartPoint[] = [];

  for (let index = 0; index < points.length; index += step) {
    sampledPoints.push(points[index]);
  }

  const lastPoint = points[points.length - 1];
  if (sampledPoints[sampledPoints.length - 1]?.timestamp !== lastPoint.timestamp) {
    sampledPoints.push(lastPoint);
  }

  return sampledPoints;
}

function buildOneDayPoints(
  intradayRows: IntradayRow[],
  eodRows: EodRow[]
): StockChartPoint[] {
  if (intradayRows.length > 0) {
    const latestDate = new Date(intradayRows[0][0] * 1000);
    const latestYear = latestDate.getFullYear();
    const latestMonth = latestDate.getMonth();
    const latestDay = latestDate.getDate();

    const sameDayRows = intradayRows.filter((row) => {
      const rowDate = new Date(row[0] * 1000);
      return (
        rowDate.getFullYear() === latestYear &&
        rowDate.getMonth() === latestMonth &&
        rowDate.getDate() === latestDay
      );
    });

    if (sameDayRows.length >= 2) {
      return sameDayRows
        .slice()
        .sort((firstRow, secondRow) => firstRow[0] - secondRow[0])
        .map((row) => ({
          timestamp: row[0] * 1000,
          price: row[1],
        }));
    }

    if (intradayRows.length >= 2) {
      return intradayRows
        .slice(0, 30)
        .sort((firstRow, secondRow) => firstRow[0] - secondRow[0])
        .map((row) => ({
          timestamp: row[0] * 1000,
          price: row[1],
        }));
    }
  }

  return eodRows
    .slice(0, 30)
    .sort((firstRow, secondRow) => firstRow[0] - secondRow[0])
    .map((row) => ({
      timestamp: row[0] * 1000,
      price: row[1],
    }));
}

function getRangeStartDate(range: Exclude<StockChartRange, "1D">, now: Date): Date {
  const nextDate = new Date(now);

  if (range === "YTD") {
    return new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
  }

  if (range === "1M") {
    nextDate.setMonth(nextDate.getMonth() - 1);
    return nextDate;
  }

  if (range === "6M") {
    nextDate.setMonth(nextDate.getMonth() - 6);
    return nextDate;
  }

  if (range === "1Y") {
    nextDate.setFullYear(nextDate.getFullYear() - 1);
    return nextDate;
  }

  if (range === "3Y") {
    nextDate.setFullYear(nextDate.getFullYear() - 3);
    return nextDate;
  }

  nextDate.setFullYear(nextDate.getFullYear() - 5);
  return nextDate;
}

function buildLongRangePoints(range: Exclude<StockChartRange, "1D">, eodRows: EodRow[]): StockChartPoint[] {
  if (eodRows.length === 0) {
    return [];
  }

  const startDate = getRangeStartDate(range, new Date());
  const startTimestampMs = startDate.getTime();

  const rangedRows = eodRows.filter((row) => row[0] * 1000 >= startTimestampMs);
  const sourceRows = rangedRows.length > 0 ? rangedRows : eodRows;

  return sourceRows
    .slice()
    .sort((firstRow, secondRow) => firstRow[0] - secondRow[0])
    .map((row) => ({
      timestamp: row[0] * 1000,
      price: row[1],
    }));
}

function buildSeriesFromRows(
  range: StockChartRange,
  intradayRows: IntradayRow[],
  eodRows: EodRow[],
  source: StockChartSeries["source"]
): StockChartSeries {
  const points =
    range === "1D"
      ? buildOneDayPoints(intradayRows, eodRows)
      : buildLongRangePoints(range, eodRows);

  const normalizedPoints = downsamplePoints(points);
  const asOfTimestamp =
    normalizedPoints.length > 0
      ? normalizedPoints[normalizedPoints.length - 1].timestamp
      : null;

  return {
    range,
    points: normalizedPoints,
    asOf: asOfTimestamp ? new Date(asOfTimestamp).toISOString() : null,
    source,
  };
}

export function getStockChartSeriesFallback(range: StockChartRange): StockChartSeries {
  return {
    range,
    points: [],
    asOf: null,
    source: "fallback",
  };
}

export function areStockChartSeriesEqual(
  first: StockChartSeries,
  second: StockChartSeries
): boolean {
  if (first === second) {
    return true;
  }
  if (
    first.range !== second.range ||
    first.points.length !== second.points.length
  ) {
    return false;
  }
  if (first.points.length === 0) {
    return true;
  }
  const firstStart = first.points[0]!;
  const secondStart = second.points[0]!;
  const firstEnd = first.points[first.points.length - 1]!;
  const secondEnd = second.points[second.points.length - 1]!;
  return (
    firstStart.timestamp === secondStart.timestamp &&
    firstStart.price === secondStart.price &&
    firstEnd.timestamp === secondEnd.timestamp &&
    firstEnd.price === secondEnd.price
  );
}

export function getMemoryCachedStockChartSeries(
  symbol: string,
  range: StockChartRange
): StockChartSeries | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }

  const intradayEntry = getMemoryIntradayRows(normalizedSymbol);
  const eodEntry = getMemoryEodRows(normalizedSymbol);

  if (range === "1D") {
    if (!intradayEntry && !eodEntry) {
      return null;
    }
  } else if (!eodEntry) {
    return null;
  }

  const source =
    range === "1D"
      ? (intradayEntry ?? eodEntry)?.source ?? "cache"
      : eodEntry?.source ?? "cache";

  const series = buildSeriesFromRows(
    range,
    intradayEntry?.rows ?? [],
    eodEntry?.rows ?? [],
    source
  );
  return series.points.length >= 2 ? series : null;
}

export async function getCachedStockChartSeries(
  symbol: string,
  range: StockChartRange
): Promise<StockChartSeries> {
  const [cachedIntradayRows, cachedEodRows] = await Promise.all([
    getCachedIntradayRows(symbol, 6),
    getCachedEodRows(symbol, 6),
  ]);

  const series = buildSeriesFromRows(range, cachedIntradayRows, cachedEodRows, "cache");
  return series.points.length > 0 ? series : getStockChartSeriesFallback(range);
}

export async function getLatestStockChartSeries(
  symbol: string,
  range: StockChartRange,
  options?: {
    forceLive?: boolean;
  }
): Promise<StockChartSeries> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  const forceLive = options?.forceLive === true;

  if (!forceLive && normalizedSymbol.length > 0) {
    const intradayEntry = getMemoryIntradayRows(normalizedSymbol);
    const eodEntry = getMemoryEodRows(normalizedSymbol);
    const now = Date.now();
    const isFreshIntraday =
      intradayEntry !== null &&
      intradayEntry.source === "live" &&
      now - intradayEntry.updatedAt < FRESH_LIVE_ROWS_TTL_MS;
    const isFreshEod =
      eodEntry !== null &&
      now - eodEntry.updatedAt < FRESH_LIVE_ROWS_TTL_MS;

    if (range === "1D" ? isFreshIntraday : isFreshEod) {
      const freshSeries = buildSeriesFromRows(
        range,
        intradayEntry?.rows ?? [],
        eodEntry?.rows ?? [],
        eodEntry?.source ?? intradayEntry?.source ?? "live"
      );
      if (freshSeries.points.length >= 2) {
        return freshSeries;
      }
    }
  }

  const cachedSeries = await getCachedStockChartSeries(symbol, range);
  const hasUsableCachedSeries = cachedSeries.points.length > 0;
  const shouldReturnCachedSeries = await shouldUseCachedChartSeries({
    asOf: cachedSeries.asOf,
    hasUsableCache: hasUsableCachedSeries,
    forceLive,
  });
  if (shouldReturnCachedSeries) {
    return cachedSeries;
  }

  try {
    if (range === "1D") {
      const [latestIntradayRows, latestEodRows] = await Promise.all([
        getLatestIntradayRows(normalizedSymbol, { forceLive }).catch(() => []),
        getLatestEodRows(normalizedSymbol, { forceLive, minRows: 6 }).catch(() => []),
      ]);

      const series = buildSeriesFromRows(range, latestIntradayRows, latestEodRows, "live");
      if (series.points.length > 0) {
        return series;
      }
    } else {
      const latestEodRows = await getLatestEodRows(normalizedSymbol, {
        forceLive,
        minRows: 6,
      });
      const intradayEntry =
        normalizedSymbol.length > 0 ? getMemoryIntradayRows(normalizedSymbol) : null;
      const hasFreshIntraday =
        intradayEntry !== null &&
        intradayEntry.source === "live" &&
        Date.now() - intradayEntry.updatedAt < FRESH_LIVE_ROWS_TTL_MS;
      if (!hasFreshIntraday && normalizedSymbol.length > 0) {
        void getLatestIntradayRows(normalizedSymbol).catch(() => {});
      }

      const series = buildSeriesFromRows(range, [], latestEodRows, "live");
      if (series.points.length > 0) {
        return series;
      }
    }
  } catch {
    // Continue to cached fallback below.
  }

  return cachedSeries.points.length > 0
    ? cachedSeries
    : getStockChartSeriesFallback(range);
}
