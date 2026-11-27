import { plugin } from "bun";

const memoryFileStore = new Map<string, string>();
const memoryAsyncStorage = new Map<string, string>();

plugin({
  name: "expo-runtime-shims",
  setup(build) {
    build.module("expo-file-system/legacy", () => ({
      exports: {
        cacheDirectory: "file:///bench-cache/",
        documentDirectory: "file:///bench-docs/",
        EncodingType: { Base64: "base64", UTF8: "utf8" },
        readAsStringAsync: async (uri: string) => {
          const val = memoryFileStore.get(uri);
          if (val === undefined) {
            throw new Error(`File not found: ${uri}`);
          }
          return val;
        },
        writeAsStringAsync: async (uri: string, content: string) => {
          memoryFileStore.set(uri, content);
        },
      },
      loader: "object",
    }));

    build.module("@react-native-async-storage/async-storage", () => ({
      exports: {
        default: {
          getItem: async (k: string) => memoryAsyncStorage.get(k) ?? null,
          setItem: async (k: string, v: string) => {
            memoryAsyncStorage.set(k, v);
          },
          removeItem: async (k: string) => {
            memoryAsyncStorage.delete(k);
          },
        },
      },
      loader: "object",
    }));

    build.module("react-native", () => ({
      exports: {
        Platform: { OS: "android" },
        StatusBar: { currentHeight: 24 },
      },
      loader: "object",
    }));
  },
});

const {
  ensureBulkConstituentQuotes,
  resetPsxClientStateForTests,
} = await import("../src/lib/psx-client");
const {
  getNetworkMetricsSummary,
  resetNetworkMetrics,
} = await import("../src/lib/network-metrics");
const { getLatestDpsMarketStatus } = await import(
  "../src/features/market/dps-market-status"
);
const { getLatestMarketSnapshot } = await import(
  "../src/features/market/market-data"
);
const { getLatestSymbols, getLatestSymbolQuote } = await import(
  "../src/features/trade/trade-data"
);
const { getLatestStockChartSeries } = await import(
  "../src/features/trade/stock-chart-data"
);
const { getLatestCompanyDetail } = await import(
  "../src/features/company/company-detail-data"
);
const { getLatestPsxAnnouncements } = await import(
  "../src/features/announcements/announcements-data"
);

type BenchRow = {
  scenario: string;
  ok: boolean;
  coldMs: number;
  warmMs: number;
  liveHttpCalls: number;
  cacheHits: number;
  deduped: number;
  detail: string;
};

async function benchmarkScenario<T>(
  scenario: string,
  runCold: () => Promise<T>,
  runWarm: () => Promise<T>,
  describeResult: (result: T) => string
): Promise<BenchRow> {
  resetNetworkMetrics();
  const coldStart = performance.now();
  let ok = true;
  let detail = "";
  try {
    const coldResult = await runCold();
    detail = describeResult(coldResult);
  } catch (error) {
    ok = false;
    detail = error instanceof Error ? error.message : String(error);
  }
  const coldMs = Math.round((performance.now() - coldStart) * 100) / 100;
  const coldMetrics = getNetworkMetricsSummary();

  resetNetworkMetrics();
  const warmStart = performance.now();
  try {
    await runWarm();
  } catch {
    ok = false;
  }
  const warmMs = Math.round((performance.now() - warmStart) * 100) / 100;

  return {
    scenario,
    ok,
    coldMs,
    warmMs,
    liveHttpCalls: coldMetrics.liveRequests,
    cacheHits: coldMetrics.cacheHits,
    deduped: coldMetrics.dedupedHits,
    detail,
  };
}

resetPsxClientStateForTests();

const results: BenchRow[] = [];

results.push(
  await benchmarkScenario(
    "1. Boot status + _k session (GET /)",
    () => getLatestDpsMarketStatus({ forceLive: true }),
    () => getLatestDpsMarketStatus(),
    (s) => `${s.uiStatus} (${s.stateText})`
  )
);

results.push(
  await benchmarkScenario(
    "2. All 17 indices (GET /indices)",
    () => getLatestMarketSnapshot({ forceLive: true }),
    () => getLatestMarketSnapshot(),
    (items) => `${items.length} indices`
  )
);

results.push(
  await benchmarkScenario(
    "3. Bulk constituents (KSE100+KMIALLSHR)",
    () => ensureBulkConstituentQuotes({ forceLive: true }),
    () => ensureBulkConstituentQuotes(),
    (map) => `${map.size} live stock quotes`
  )
);

results.push(
  await benchmarkScenario(
    "4. All symbols list (/symbols)",
    () => getLatestSymbols({ forceLive: true }),
    () => getLatestSymbols(),
    (syms) => `${syms.length} symbols`
  )
);

results.push(
  await benchmarkScenario(
    "5. Stock quote w/ bulk fast-path (OGDC)",
    () => getLatestSymbolQuote("OGDC", { preferBulkConstituents: true }),
    () => getLatestSymbolQuote("OGDC", { preferBulkConstituents: true }),
    (q) => `PKR ${q.lastPrice} (${q.source})`
  )
);

results.push(
  await benchmarkScenario(
    "6. Chart 1D + 1Y switch (OGDC)",
    async () => {
      const s1d = await getLatestStockChartSeries("OGDC", "1D", {
        forceLive: true,
      });
      return s1d;
    },
    () => getLatestStockChartSeries("OGDC", "1Y"),
    (s) => `${s.points.length} pts`
  )
);

results.push(
  await benchmarkScenario(
    "7. Company detail (/company/OGDC)",
    () => getLatestCompanyDetail("OGDC", { forceLive: true }),
    () => getLatestCompanyDetail("OGDC"),
    (d) => (d ? `${d.companyName} (${d.announcements.length} ann)` : "null")
  )
);

results.push(
  await benchmarkScenario(
    "8. Announcements (POST /announcements)",
    () => getLatestPsxAnnouncements("psxNotices", { forceLive: true }),
    () => getLatestPsxAnnouncements("psxNotices"),
    (a) => `${a.items.length} notices`
  )
);

console.log("\n=== PSX Folio Live Network & Cache Benchmark ===");
console.table(results);
