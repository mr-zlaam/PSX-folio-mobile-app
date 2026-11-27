import * as FileSystem from "expo-file-system/legacy";
import {
  fetchPsxEodRows,
  fetchPsxIntradayRows,
} from "@/src/lib/psx-client";

export type IntradayRow = [number, number, number];
export type EodRow = [number, number, number, number];

const TIMESERIES_CACHE_VERSION = 2;
const MEMORY_ROWS_TTL_MS = 30 * 60 * 1000;
const FRESH_EOD_TTL_MS = 6 * 60 * 60 * 1000;

type MemoryCacheEntry<T> = {
  rows: T[];
  updatedAt: number;
  loadedAt: number;
  source: "live" | "cache";
};

type CacheSnapshot<T> = {
  cacheVersion?: number;
  updatedAt: string;
  rows: T[];
};

const intradayRowsMemoryCache = new Map<string, MemoryCacheEntry<IntradayRow>>();
const eodRowsMemoryCache = new Map<string, MemoryCacheEntry<EodRow>>();
const inFlightIntradayRequests = new Map<string, Promise<IntradayRow[]>>();
const inFlightEodRequests = new Map<string, Promise<EodRow[]>>();

export function resetTimeseriesStoreForTests(): void {
  intradayRowsMemoryCache.clear();
  eodRowsMemoryCache.clear();
  inFlightIntradayRequests.clear();
  inFlightEodRequests.clear();
}

function getValidMemoryEntry<T>(
  cache: Map<string, MemoryCacheEntry<T>>,
  normalizedSymbol: string,
  ttlMs = MEMORY_ROWS_TTL_MS
): MemoryCacheEntry<T> | null {
  const entry = cache.get(normalizedSymbol);
  if (!entry) {
    return null;
  }
  if (Date.now() - entry.loadedAt > ttlMs) {
    cache.delete(normalizedSymbol);
    return null;
  }
  return entry;
}

function setMemoryEntry<T>(
  cache: Map<string, MemoryCacheEntry<T>>,
  normalizedSymbol: string,
  rows: T[],
  source: "live" | "cache",
  updatedAtMs = Date.now()
): void {
  if (rows.length === 0) {
    return;
  }
  const now = Date.now();
  const existing = cache.get(normalizedSymbol);
  if (
    source === "cache" &&
    existing &&
    existing.source === "live" &&
    now - existing.loadedAt <= MEMORY_ROWS_TTL_MS
  ) {
    return;
  }
  cache.set(normalizedSymbol, {
    rows,
    updatedAt: updatedAtMs,
    loadedAt: now,
    source,
  });
}

function getIntradayCacheFileUri(symbol: string): string | null {
  if (!FileSystem.documentDirectory) {
    return null;
  }
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }
  return `${FileSystem.documentDirectory}psx-chart-int-${normalizedSymbol}.json`;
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

function getEodCacheFileUri(symbol: string): string | null {
  if (!FileSystem.documentDirectory) {
    return null;
  }
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }
  return `${FileSystem.documentDirectory}psx-chart-eod-${normalizedSymbol}.json`;
}

function getLegacyEodCacheFileUri(symbol: string): string | null {
  if (!FileSystem.documentDirectory) {
    return null;
  }
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }
  return `${FileSystem.documentDirectory}psx-eod-${normalizedSymbol}.json`;
}

function isIntradayRow(row: unknown): row is IntradayRow {
  if (!Array.isArray(row) || row.length < 3) {
    return false;
  }
  const [timestamp, price, volume] = row;
  return (
    typeof timestamp === "number" &&
    Number.isFinite(timestamp) &&
    typeof price === "number" &&
    Number.isFinite(price) &&
    typeof volume === "number" &&
    Number.isFinite(volume)
  );
}

function isEodRow(row: unknown): row is EodRow {
  if (!Array.isArray(row) || row.length < 4) {
    return false;
  }
  const [timestamp, closePrice, volume, openPrice] = row;
  return (
    typeof timestamp === "number" &&
    Number.isFinite(timestamp) &&
    typeof closePrice === "number" &&
    Number.isFinite(closePrice) &&
    typeof volume === "number" &&
    Number.isFinite(volume) &&
    typeof openPrice === "number" &&
    Number.isFinite(openPrice)
  );
}

export function normalizeIntradayRows(rows: unknown): IntradayRow[] {
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows
    .filter(isIntradayRow)
    .map((row) => [row[0], row[1], row[2]] as IntradayRow)
    .sort((firstRow, secondRow) => secondRow[0] - firstRow[0]);
}

export function normalizeEodRows(rows: unknown): EodRow[] {
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows
    .filter(isEodRow)
    .map((row) => [row[0], row[1], row[2], row[3]] as EodRow)
    .sort((firstRow, secondRow) => secondRow[0] - firstRow[0]);
}

async function readRowsSnapshotFromUris<T>(
  uris: (string | null)[],
  normalizeRows: (rows: unknown) => T[],
  minRows = 1
): Promise<{ rows: T[]; updatedAtMs: number } | null> {
  for (const uri of uris) {
    if (!uri) {
      continue;
    }
    try {
      const rawSnapshot = await FileSystem.readAsStringAsync(uri);
      const parsedSnapshot = JSON.parse(rawSnapshot) as Partial<CacheSnapshot<T>>;
      if (parsedSnapshot.cacheVersion !== TIMESERIES_CACHE_VERSION) {
        continue;
      }
      const rows = normalizeRows(parsedSnapshot.rows);
      if (rows.length < minRows) {
        continue;
      }
      const parsedUpdatedAt =
        typeof parsedSnapshot.updatedAt === "string"
          ? new Date(parsedSnapshot.updatedAt).getTime()
          : NaN;
      return {
        rows,
        updatedAtMs: Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : 0,
      };
    } catch {
      // Try next URI.
    }
  }
  return null;
}

async function writeRowsToCache<T>(
  cacheFileUri: string | null,
  rows: T[]
): Promise<void> {
  if (!cacheFileUri || rows.length === 0) {
    return;
  }

  const snapshot: CacheSnapshot<T> = {
    cacheVersion: TIMESERIES_CACHE_VERSION,
    updatedAt: new Date().toISOString(),
    rows,
  };

  try {
    await FileSystem.writeAsStringAsync(cacheFileUri, JSON.stringify(snapshot));
  } catch {
    // Ignore cache write errors to keep UI responsive.
  }
}

export function getMemoryIntradayRows(
  symbol: string
): MemoryCacheEntry<IntradayRow> | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }
  return getValidMemoryEntry(intradayRowsMemoryCache, normalizedSymbol);
}

export function getMemoryEodRows(symbol: string): MemoryCacheEntry<EodRow> | null {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }
  return getValidMemoryEntry(eodRowsMemoryCache, normalizedSymbol);
}

export async function getCachedIntradayRows(
  symbol: string,
  minRows = 1
): Promise<IntradayRow[]> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return [];
  }

  const memoryEntry = getValidMemoryEntry(intradayRowsMemoryCache, normalizedSymbol);
  if (memoryEntry && memoryEntry.rows.length >= minRows) {
    return memoryEntry.rows;
  }

  const snapshot = await readRowsSnapshotFromUris(
    [
      getIntradayCacheFileUri(normalizedSymbol),
      getLegacyIntradayCacheFileUri(normalizedSymbol),
    ],
    normalizeIntradayRows,
    minRows
  );
  if (snapshot && snapshot.rows.length >= minRows) {
    setMemoryEntry(
      intradayRowsMemoryCache,
      normalizedSymbol,
      snapshot.rows,
      "cache",
      snapshot.updatedAtMs > 0 ? snapshot.updatedAtMs : Date.now()
    );
    return snapshot.rows;
  }

  return [];
}

export async function getCachedEodRows(
  symbol: string,
  minRows = 1
): Promise<EodRow[]> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return [];
  }

  const memoryEntry = getValidMemoryEntry(
    eodRowsMemoryCache,
    normalizedSymbol,
    FRESH_EOD_TTL_MS
  );
  if (memoryEntry && memoryEntry.rows.length >= minRows) {
    return memoryEntry.rows;
  }

  const snapshot = await readRowsSnapshotFromUris(
    [
      getEodCacheFileUri(normalizedSymbol),
      getLegacyEodCacheFileUri(normalizedSymbol),
    ],
    normalizeEodRows,
    minRows
  );
  if (snapshot && snapshot.rows.length >= minRows) {
    setMemoryEntry(
      eodRowsMemoryCache,
      normalizedSymbol,
      snapshot.rows,
      "cache",
      snapshot.updatedAtMs > 0 ? snapshot.updatedAtMs : Date.now()
    );
    return snapshot.rows;
  }

  return [];
}

export async function getLatestIntradayRows(
  symbol: string,
  options?: { forceLive?: boolean }
): Promise<IntradayRow[]> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    throw new Error("Symbol is required for intraday rows");
  }

  const forceLive = options?.forceLive === true;
  const inFlightKey = `${normalizedSymbol}:${forceLive ? "force" : "normal"}`;
  const existing = inFlightIntradayRequests.get(inFlightKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const payloadRows = await fetchPsxIntradayRows(normalizedSymbol, { forceLive });
    const rows = normalizeIntradayRows(payloadRows);
    if (rows.length === 0) {
      throw new Error(`Intraday API returned empty rows for ${normalizedSymbol}`);
    }

    setMemoryEntry(intradayRowsMemoryCache, normalizedSymbol, rows, "live");
    await writeRowsToCache(getIntradayCacheFileUri(normalizedSymbol), rows);
    return rows;
  })();

  inFlightIntradayRequests.set(inFlightKey, promise);
  try {
    return await promise;
  } finally {
    inFlightIntradayRequests.delete(inFlightKey);
  }
}

export async function getLatestEodRows(
  symbol: string,
  options?: { forceLive?: boolean; minRows?: number }
): Promise<EodRow[]> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    throw new Error("Symbol is required for EOD rows");
  }

  const forceLive = options?.forceLive === true;
  const minRows = options?.minRows ?? 1;

  if (!forceLive) {
    const memoryEntry = getValidMemoryEntry(
      eodRowsMemoryCache,
      normalizedSymbol,
      FRESH_EOD_TTL_MS
    );
    if (
      memoryEntry &&
      memoryEntry.rows.length >= minRows &&
      Date.now() - memoryEntry.updatedAt < FRESH_EOD_TTL_MS
    ) {
      return memoryEntry.rows;
    }

    const diskSnapshot = await readRowsSnapshotFromUris(
      [
        getEodCacheFileUri(normalizedSymbol),
        getLegacyEodCacheFileUri(normalizedSymbol),
      ],
      normalizeEodRows,
      minRows
    );
    if (
      diskSnapshot &&
      diskSnapshot.updatedAtMs > 0 &&
      Date.now() - diskSnapshot.updatedAtMs < FRESH_EOD_TTL_MS
    ) {
      setMemoryEntry(
        eodRowsMemoryCache,
        normalizedSymbol,
        diskSnapshot.rows,
        "cache",
        diskSnapshot.updatedAtMs
      );
      return diskSnapshot.rows;
    }
  }

  const inFlightKey = `${normalizedSymbol}:${forceLive ? "force" : "normal"}`;
  const existing = inFlightEodRequests.get(inFlightKey);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const payloadRows = await fetchPsxEodRows(normalizedSymbol, { forceLive });
    const rows = normalizeEodRows(payloadRows);
    if (rows.length === 0) {
      throw new Error(`EOD API returned empty rows for ${normalizedSymbol}`);
    }

    setMemoryEntry(eodRowsMemoryCache, normalizedSymbol, rows, "live");
    await writeRowsToCache(getEodCacheFileUri(normalizedSymbol), rows);
    return rows;
  })();

  inFlightEodRequests.set(inFlightKey, promise);
  try {
    return await promise;
  } finally {
    inFlightEodRequests.delete(inFlightKey);
  }
}
