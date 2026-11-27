import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { resetPsxClientStateForTests } from "@/src/lib/psx-client";

const memoryFileStore = new Map<string, string>();
let mockMarketStatus: "OPEN" | "CLOSED" | "HALTED" = "OPEN";

mock.module("expo-file-system/legacy", () => ({
  documentDirectory: "file:///mock-docs/",
  readAsStringAsync: async (uri: string) => {
    const content = memoryFileStore.get(uri);
    if (content === undefined) {
      throw new Error(`File not found: ${uri}`);
    }
    return content;
  },
  writeAsStringAsync: async (uri: string, content: string) => {
    memoryFileStore.set(uri, content);
  },
}));

mock.module("@/src/features/market/dps-market-status", () => ({
  getCachedDpsMarketStatus: async () => ({
    primaryBoardKey: "REG",
    primaryBoardTitle: "Regular",
    stateText: mockMarketStatus,
    uiStatus: mockMarketStatus,
    boards: [],
    fetchedAt: new Date().toISOString(),
    source: "cache" as const,
  }),
}));

const chartDataModule = await import("./stock-chart-data");
const {
  getCachedStockChartSeries,
  getLatestStockChartSeries,
  getMemoryCachedStockChartSeries,
  resetStockChartMemoryCacheForTests,
} = chartDataModule;

type StockChartRange = import("./stock-chart-data").StockChartRange;

const originalFetch = globalThis.fetch;

function makeSampleIntradayRows(): [number, number, number][] {
  const nowSec = Math.floor(Date.now() / 1000);
  const rows: [number, number, number][] = [];
  for (let i = 0; i < 20; i += 1) {
    rows.push([nowSec - i * 300, 300 + (i % 5), 100 + i]);
  }
  return rows;
}

function makeSampleEodRows(): [number, number, number, number][] {
  const nowSec = Math.floor(Date.now() / 1000);
  const daySec = 86_400;
  const rows: [number, number, number, number][] = [];
  for (let i = 0; i < 400; i += 1) {
    const price = 250 + Math.sin(i * 0.2) * 20 + i * 0.05;
    rows.push([nowSec - i * daySec, Number(price.toFixed(2)), 50_000, Number(price.toFixed(2))]);
  }
  return rows;
}

describe("stock-chart-data", () => {
  beforeEach(() => {
    memoryFileStore.clear();
    resetPsxClientStateForTests();
    resetStockChartMemoryCacheForTests();
    mockMarketStatus = "OPEN";
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    memoryFileStore.clear();
    resetPsxClientStateForTests();
    resetStockChartMemoryCacheForTests();
  });

  it("populates synchronous memory cache across all 7 ranges after 1D fetch", async () => {
    let networkCalls = 0;
    const intradayRows = makeSampleIntradayRows();
    const eodRows = makeSampleEodRows();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      networkCalls += 1;
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(
          `<html><script>window.__ps={"_k":"chart-tok"};</script></html>`,
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/OGDC") {
        return new Response(
          JSON.stringify({ status: 1, data: intradayRows }),
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/OGDC") {
        return new Response(JSON.stringify({ status: 1, data: eodRows }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const initialSeries = await getLatestStockChartSeries("OGDC", "1D");
    expect(initialSeries.source).toBe("live");
    expect(initialSeries.points.length).toBeGreaterThanOrEqual(2);

    const callsAfterInitial = networkCalls;
    const allRanges: StockChartRange[] = [
      "1D",
      "1M",
      "6M",
      "YTD",
      "1Y",
      "3Y",
      "5Y",
    ];

    const t0 = performance.now();
    for (const range of allRanges) {
      const memSeries = getMemoryCachedStockChartSeries("OGDC", range);
      expect(memSeries).not.toBeNull();
      expect(memSeries!.points.length).toBeGreaterThanOrEqual(2);
    }
    const elapsedMs = performance.now() - t0;

    expect(elapsedMs).toBeLessThan(20);
    expect(networkCalls).toBe(callsAfterInitial);
  });

  it("serves subsequent range switches from fresh memory cache with zero network calls", async () => {
    let apiCalls = 0;
    const intradayRows = makeSampleIntradayRows();
    const eodRows = makeSampleEodRows();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(
          `<html><script>window.__ps={"_k":"chart-tok-2"};</script></html>`,
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/OGDC") {
        apiCalls += 1;
        return new Response(
          JSON.stringify({ status: 1, data: intradayRows }),
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/OGDC") {
        apiCalls += 1;
        return new Response(JSON.stringify({ status: 1, data: eodRows }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    await getLatestStockChartSeries("OGDC", "1D");
    expect(apiCalls).toBe(2);

    const oneYearSeries = await getLatestStockChartSeries("OGDC", "1Y");
    expect(oneYearSeries.points.length).toBeGreaterThanOrEqual(2);
    expect(apiCalls).toBe(2);
  });

  it("uses cached chart data when market is CLOSED unless forceLive is true", async () => {
    let apiCalls = 0;
    const intradayRows = makeSampleIntradayRows();
    const eodRows = makeSampleEodRows();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(
          `<html><script>window.__ps={"_k":"chart-tok-3"};</script></html>`,
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/OGDC") {
        apiCalls += 1;
        return new Response(
          JSON.stringify({ status: 1, data: intradayRows }),
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/OGDC") {
        apiCalls += 1;
        return new Response(JSON.stringify({ status: 1, data: eodRows }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    // Seed disk cache while live, then clear memory cache and close market.
    await getLatestStockChartSeries("OGDC", "1D");
    expect(apiCalls).toBe(2);

    resetStockChartMemoryCacheForTests();
    resetPsxClientStateForTests();
    mockMarketStatus = "CLOSED";

    const cachedWhileClosed = await getLatestStockChartSeries("OGDC", "1D");
    expect(cachedWhileClosed.source).toBe("cache");
    expect(cachedWhileClosed.points.length).toBeGreaterThanOrEqual(2);
    expect(apiCalls).toBe(2);

    const forcedLive = await getLatestStockChartSeries("OGDC", "1D", {
      forceLive: true,
    });
    expect(forcedLive.source).toBe("live");
    expect(apiCalls).toBe(4);
  });

  it("keeps disk-loaded rows warm in memory across all 7 ranges even when disk snapshot is > 10 minutes old", async () => {
    const staleIso = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    memoryFileStore.set(
      "file:///mock-docs/psx-chart-int-OGDC.json",
      JSON.stringify({
        cacheVersion: 2,
        updatedAt: staleIso,
        rows: makeSampleIntradayRows(),
      })
    );
    memoryFileStore.set(
      "file:///mock-docs/psx-chart-eod-OGDC.json",
      JSON.stringify({
        cacheVersion: 2,
        updatedAt: staleIso,
        rows: makeSampleEodRows(),
      })
    );
    mockMarketStatus = "CLOSED";

    const cached1d = await getCachedStockChartSeries("OGDC", "1D");
    expect(cached1d.points.length).toBeGreaterThanOrEqual(2);

    const allRanges: StockChartRange[] = [
      "1D",
      "1M",
      "6M",
      "YTD",
      "1Y",
      "3Y",
      "5Y",
    ];
    for (const range of allRanges) {
      const memSeries = getMemoryCachedStockChartSeries("OGDC", range);
      expect(memSeries).not.toBeNull();
      expect(memSeries!.points.length).toBeGreaterThanOrEqual(2);
    }
  });
});
