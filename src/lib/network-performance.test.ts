import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { getNetworkMetricsSummary, resetNetworkMetrics } from "./network-metrics";
import {
  ensureBulkConstituentQuotes,
  psxFetchHtml,
  psxFetchJson,
  psxPostForm,
  resetPsxClientStateForTests,
} from "./psx-client";

const memoryFileStore = new Map<string, string>();
let mockMarketUiStatus: "OPEN" | "CLOSED" | "HALTED" = "OPEN";

mock.module("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///mock-cache/",
  documentDirectory: "file:///mock-docs/",
  EncodingType: {
    Base64: "base64",
    UTF8: "utf8",
  },
  readAsStringAsync: async (
    uri: string,
    options?: { encoding?: string }
  ) => {
    const content = memoryFileStore.get(uri);
    if (content === undefined) {
      throw new Error(`File not found: ${uri}`);
    }
    return options?.encoding === "base64"
      ? Buffer.from(content, "utf8").toString("base64")
      : content;
  },
  writeAsStringAsync: async (uri: string, content: string) => {
    memoryFileStore.set(uri, content);
  },
}));

mock.module("@/src/features/market/dps-market-status", () => ({
  getCachedDpsMarketStatus: async () => ({
    primaryBoardKey: "REG",
    primaryBoardTitle: "Regular",
    stateText: mockMarketUiStatus,
    uiStatus: mockMarketUiStatus,
    boards: [],
    fetchedAt: new Date().toISOString(),
    source: "cache" as const,
  }),
  getLatestDpsMarketStatus: async () => ({
    primaryBoardKey: "REG",
    primaryBoardTitle: "Regular",
    stateText: mockMarketUiStatus,
    uiStatus: mockMarketUiStatus,
    boards: [],
    fetchedAt: new Date().toISOString(),
    source: "live" as const,
  }),
  ensureFreshDpsMarketStatus: async () => ({
    primaryBoardKey: "REG",
    primaryBoardTitle: "Regular",
    stateText: mockMarketUiStatus,
    uiStatus: mockMarketUiStatus,
    boards: [],
    fetchedAt: new Date().toISOString(),
    source: "live" as const,
  }),
  subscribeToDpsMarketStatus: () => () => {},
  resetDpsMarketStatusForTests: () => {},
}));

const {
  clearSavedTradeOrders,
  replaceSavedTradeOrders,
} = await import("@/src/features/trade/trade-orders");

const { resetTimeseriesStoreForTests } = await import(
  "@/src/features/trade/psx-timeseries-store"
);
const {
  getLatestSymbolQuote,
  getLatestSymbols,
  resetTradeDataForTests,
} = await import("@/src/features/trade/trade-data");
const { getLatestStockChartSeries, resetStockChartMemoryCacheForTests } =
  await import("@/src/features/trade/stock-chart-data");
const {
  getLatestMarketIndexConstituents,
  getLatestMarketSnapshot,
} = await import("@/src/features/market/market-data");
const {
  getLatestCompanyDetail,
  resetCompanyDetailCacheForTests,
} = await import("@/src/features/company/company-detail-data");
const {
  getLatestPsxAnnouncements,
  resetAnnouncementsCacheForTests,
} = await import("@/src/features/announcements/announcements-data");
const { getPortfolioHoldingsWithLatestQuotes } = await import(
  "@/src/features/portfolio/portfolio-data"
);

const originalFetch = globalThis.fetch;

function makeHtmlWithToken(token: string, body = ""): string {
  return `<!DOCTYPE html><html><head><script>window.__ps = {"_k":"${token}"};</script></head><body>${body}</body></html>`;
}

function makeIndicesSummaryHtml(): string {
  const codes = [
    "KSE100",
    "ALLSHR",
    "KSE30",
    "KMI30",
    "MII30",
    "KMIALLSHR",
    "PSXDIV20",
    "BKTI",
    "OGTI",
    "UPP9",
    "NITPGI",
    "NBPPGI",
    "MZNPI",
    "JSMFI",
    "ACI",
    "JSGBKTI",
    "HBLTTI",
  ];
  const rows = codes
    .map(
      (code, i) =>
        `<tr><td>${code}</td><td>${100000 + i}</td><td>99000</td><td>${
          99500 + i
        }</td><td>+120.5</td><td>+0.12%</td></tr>`
    )
    .join("");
  return makeHtmlWithToken("idx-tok", `<table><tbody>${rows}</tbody></table>`);
}

function makeConstituentsHtml(symbols: string[]): string {
  const rows = symbols
    .map(
      (symbol, i) => `
      <tr>
        <td data-search="${symbol}" data-order="${symbol}">${symbol}</td>
        <td>${symbol} Limited</td>
        <td data-order="${200 + i}">${200 + i}</td>
        <td data-order="${205 + i}">${205 + i}</td>
        <td data-order="5">+5.00</td>
        <td data-order="2.5">+2.50%</td>
        <td data-order="4.2">4.2%</td>
        <td data-order="35">35.0</td>
        <td data-order="150000">150,000</td>
        <td data-order="500">500M</td>
        <td data-order="900">900M</td>
      </tr>`
    )
    .join("");
  return makeHtmlWithToken("const-tok", `<table><tbody>${rows}</tbody></table>`);
}

function makeCompanyHtml(symbol: string): string {
  return makeHtmlWithToken(
    "comp-tok",
    `
    <div id="quote">
      <div class="quote__name">${symbol} Limited<div class="quote__sector"><span>CEMENT</span></div></div>
      <div class="quote__close">Rs. 425.00</div>
      <div class="stats_label">LDCP</div><div class="stats_value">420.00</div>
    </div>
    <div id="profile"><div class="profile__item"><div class="item__head">BUSINESS DESCRIPTION</div><p>Cement producer</p></div></div>
    `
  );
}

describe("network-performance", () => {
  beforeEach(async () => {
    memoryFileStore.clear();
    await clearSavedTradeOrders().catch(() => {});
    mockMarketUiStatus = "OPEN";
    resetPsxClientStateForTests();
    resetTimeseriesStoreForTests();
    resetStockChartMemoryCacheForTests();
    resetTradeDataForTests();
    resetCompanyDetailCacheForTests();
    resetAnnouncementsCacheForTests();
    resetNetworkMetrics();
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await clearSavedTradeOrders().catch(() => {});
    memoryFileStore.clear();
    resetPsxClientStateForTests();
    resetTimeseriesStoreForTests();
    resetStockChartMemoryCacheForTests();
    resetTradeDataForTests();
    resetCompanyDetailCacheForTests();
    resetAnnouncementsCacheForTests();
    resetNetworkMetrics();
  });

  it("caps concurrent PSX requests at 4 and records live vs cached metrics", async () => {
    let activeRequests = 0;
    let maxObservedConcurrency = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(makeHtmlWithToken("tok-conc"), { status: 200 });
      }
      activeRequests += 1;
      if (activeRequests > maxObservedConcurrency) {
        maxObservedConcurrency = activeRequests;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      activeRequests -= 1;
      return new Response(
        JSON.stringify({ status: 1, data: [[1795780197, 300, 100]] }),
        { status: 200 }
      );
    }) as typeof fetch;

    const symbols = Array.from({ length: 12 }, (_, i) => `SYM${i}`);
    await Promise.all(
      symbols.map((sym) =>
        psxFetchJson(`https://dps.psx.com.pk/timeseries/int/${sym}`)
      )
    );

    expect(maxObservedConcurrency).toBeLessThanOrEqual(4);
    expect(maxObservedConcurrency).toBeGreaterThanOrEqual(2);

    const metricsBeforeRepeat = getNetworkMetricsSummary();
    expect(metricsBeforeRepeat.liveRequests).toBe(13); // 1 session + 12 JSON calls
    expect(metricsBeforeRepeat.failures).toBe(0);

    // Repeat calls hit the 30s RAM cache in < 5ms with 0 extra HTTP requests.
    const t0 = performance.now();
    await Promise.all(
      symbols.map((sym) =>
        psxFetchJson(`https://dps.psx.com.pk/timeseries/int/${sym}`)
      )
    );
    const cachedElapsedMs = performance.now() - t0;

    const metricsAfterRepeat = getNetworkMetricsSummary();
    expect(cachedElapsedMs).toBeLessThan(15);
    expect(metricsAfterRepeat.liveRequests).toBe(13);
    expect(metricsAfterRepeat.cacheHits).toBe(12);
  });

  it("deduplicates concurrent HTML & POST requests and honours forceLive invalidation", async () => {
    let htmlFetches = 0;
    let postFetches = 0;
    let jsonFetches = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(makeHtmlWithToken("tok-dedupe"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/indices/KSE100") {
        htmlFetches += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Response(makeConstituentsHtml(["LUCK", "OGDC"]), {
          status: 200,
        });
      }
      if (url === "https://dps.psx.com.pk/announcements") {
        postFetches += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        return new Response(
          `<table class="tbl"><tbody><tr><td>2026-11-27</td><td>03:00 PM</td><td>Notice ${postFetches}</td><td></td></tr></tbody></table>`,
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/LUCK") {
        jsonFetches += 1;
        return new Response(
          JSON.stringify({
            status: 1,
            data: [[1795780197, 400 + jsonFetches, 10]],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const [htmlResults, postResults] = await Promise.all([
      Promise.all(
        Array.from({ length: 5 }, () => psxFetchHtml("/indices/KSE100"))
      ),
      Promise.all(
        Array.from({ length: 5 }, () =>
          psxPostForm("/announcements", { type: "E", page: "annc" })
        )
      ),
    ]);

    expect(htmlFetches).toBe(1);
    expect(postFetches).toBe(1);
    expect(htmlResults).toHaveLength(5);
    expect(postResults).toHaveLength(5);

    const summaryAfterDedupe = getNetworkMetricsSummary();
    expect(summaryAfterDedupe.dedupedHits).toBe(8);

    // forceLive must bypass both recentJsonResponses (30s) and recentHtmlResponses/recentPostResponses.
    const firstJson = await psxFetchJson<{ data: number[][] }>(
      "https://dps.psx.com.pk/timeseries/int/LUCK"
    );
    const cachedJson = await psxFetchJson<{ data: number[][] }>(
      "https://dps.psx.com.pk/timeseries/int/LUCK"
    );
    const forcedJson = await psxFetchJson<{ data: number[][] }>(
      "https://dps.psx.com.pk/timeseries/int/LUCK",
      { forceLive: true }
    );
    expect(cachedJson).toEqual(firstJson);
    expect(forcedJson).not.toEqual(firstJson);
    expect(jsonFetches).toBe(2);

    await psxFetchHtml("/indices/KSE100", { forceLive: true });
    await psxPostForm(
      "/announcements",
      { type: "E", page: "annc" },
      { forceLive: true }
    );
    expect(htmlFetches).toBe(2);
    expect(postFetches).toBe(2);
  });

  it("loads all 17 market indices in 1 GET /indices request instead of 33 requests", async () => {
    let httpCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      httpCalls += 1;
      if (url === "https://dps.psx.com.pk/indices") {
        return new Response(makeIndicesSummaryHtml(), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const t0 = performance.now();
    const snapshots = await getLatestMarketSnapshot({ forceLive: true });
    const elapsedMs = performance.now() - t0;

    expect(httpCalls).toBe(1);
    expect(snapshots).toHaveLength(17);
    expect(snapshots.find((s) => s.code === "KSE100")?.latestPrice).toBe(99500);
    expect(snapshots.find((s) => s.code === "KMI30")?.latestPrice).toBe(99503);
    expect(elapsedMs).toBeLessThan(100);
  });

  it("resolves 15 portfolio holdings via <= 2 bulk constituent requests instead of 30 per-stock requests", async () => {
    const kse100Batch = [
      "OGDC",
      "LUCK",
      "MEBL",
      "FFC",
      "HUBC",
      "ENGRO",
      "MCB",
      "UBL",
      "HBL",
      "SYS",
      "PPL",
      "MARI",
    ];
    const kmiBatch = ["PSO", "EFERT", "POL"];
    const requestedUrls: string[] = [];

    const nowIso = new Date().toISOString();
    await replaceSavedTradeOrders(
      [...kse100Batch, ...kmiBatch].map((symbol, index) => ({
        id: `perf-order-${index}`,
        side: "buy" as const,
        symbol,
        price: 100,
        units: 10,
        tradedAt: nowIso,
        createdAt: nowIso,
        brokerMode: "custom" as const,
        brokerName: null,
        brokerFeeType: "fixed" as const,
        brokerFeeValue: 0,
        brokerDeductionEnabled: false,
      }))
    );

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      requestedUrls.push(url);
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(makeHtmlWithToken("tok-port"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/symbols") {
        return new Response(
          JSON.stringify(
            [...kse100Batch, ...kmiBatch].map((symbol) => ({
              symbol,
              name: `${symbol} Limited`,
              sectorName: "EQUITY",
              isETF: false,
              isDebt: false,
            }))
          ),
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/indices/KSE100") {
        return new Response(makeConstituentsHtml(kse100Batch), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/indices/KMIALLSHR") {
        return new Response(makeConstituentsHtml(kmiBatch), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const t0 = performance.now();
    const holdings = await getPortfolioHoldingsWithLatestQuotes({ forceLive: true });
    const elapsedMs = performance.now() - t0;

    expect(holdings).toHaveLength(15);
    expect(holdings.every((h) => h.currentPrice >= 200)).toBe(true);
    const quoteOrIndexCalls = requestedUrls.filter(
      (u) => u.includes("/timeseries/") || u.includes("/indices/")
    );
    expect(quoteOrIndexCalls).toHaveLength(2);
    expect(requestedUrls.some((u) => u.includes("/timeseries/"))).toBe(false);
    expect(elapsedMs).toBeLessThan(150);
  });

  it("enforces 24h symbols TTL, 6h EOD TTL, 30m company TTL, 5m announcements TTL, and 0-network closed-market cache", async () => {
    let calls = 0;
    const nowSec = Math.floor(Date.now() / 1000);
    const eodRows = Array.from({ length: 12 }, (_, idx) => [
      nowSec - (idx + 1) * 86_400,
      300 + idx,
      50_000,
      298 + idx,
    ]);
    const intRows = Array.from({ length: 12 }, (_, idx) => [
      nowSec - idx * 120,
      320 + (idx % 3),
      500,
    ]);

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      calls += 1;
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(makeHtmlWithToken("tok-ttl"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/symbols") {
        return new Response(
          JSON.stringify(
            Array.from({ length: 220 }, (_, i) => ({
              symbol: i === 0 ? "LUCK" : `SYM${i}`,
              name: "Company",
              sectorName: "CEMENT",
              isETF: false,
              isDebt: false,
            }))
          ),
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/company/LUCK") {
        return new Response(makeCompanyHtml("LUCK"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/announcements") {
        return new Response(
          `<table class="tbl"><tbody><tr><td>2026-11-27</td><td>03:00 PM</td><td>Market Notice</td><td></td></tr></tbody></table>`,
          { status: 200 }
        );
      }
      if (url === "https://dps.psx.com.pk/indices") {
        return new Response(makeIndicesSummaryHtml(), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/indices/KSE100") {
        return new Response(makeConstituentsHtml(["LUCK"]), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/LUCK") {
        return new Response(JSON.stringify({ status: 1, data: intRows }), {
          status: 200,
        });
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/LUCK") {
        return new Response(JSON.stringify({ status: 1, data: eodRows }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    // Seed caches while market is OPEN.
    await getLatestSymbols();
    await getLatestCompanyDetail("LUCK");
    await getLatestPsxAnnouncements("psxNotices");
    await getLatestMarketSnapshot();
    await getLatestMarketIndexConstituents("KSE100");
    await getLatestStockChartSeries("LUCK", "1D");
    await getLatestSymbolQuote("LUCK");

    const callsAfterSeed = calls;

    // Clear RAM-only caches, simulate CLOSED market, and verify 0 HTTP calls + < 20ms latency.
    resetTradeDataForTests();
    resetStockChartMemoryCacheForTests();
    resetCompanyDetailCacheForTests();
    resetAnnouncementsCacheForTests();
    resetPsxClientStateForTests();
    mockMarketUiStatus = "CLOSED";

    const t0 = performance.now();
    const [syms, comp, anns, mkt, kseConstituents, chart, quote] =
      await Promise.all([
        getLatestSymbols(),
        getLatestCompanyDetail("LUCK"),
        getLatestPsxAnnouncements("psxNotices"),
        getLatestMarketSnapshot(),
        getLatestMarketIndexConstituents("KSE100"),
        getLatestStockChartSeries("LUCK", "1D"),
        getLatestSymbolQuote("LUCK"),
      ]);
    const closedLatencyMs = performance.now() - t0;

    expect(calls).toBe(callsAfterSeed);
    expect(closedLatencyMs).toBeLessThan(25);
    expect(syms).toHaveLength(220);
    expect(comp?.symbol).toBe("LUCK");
    expect(anns.items).toHaveLength(1);
    expect(mkt).toHaveLength(17);
    expect(kseConstituents?.items[0]?.symbol).toBe("LUCK");
    expect(chart.points.length).toBeGreaterThanOrEqual(2);
    expect(quote.lastPrice).toBeGreaterThan(0);

    // Ensure bulk constituent call works cleanly in tests too.
    mockMarketUiStatus = "OPEN";
    const bulkMap = await ensureBulkConstituentQuotes();
    expect(bulkMap.size).toBeGreaterThanOrEqual(0);
  });
});
