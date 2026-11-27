import { ensureBulkConstituentQuotes } from "@/src/lib/psx-client";
import { getLatestSymbols } from "@/src/features/trade/trade-data";
import { getLatestDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { getLatestStockChartSeries } from "@/src/features/trade/stock-chart-data";

void (async () => {
  // GET / warms both market status and the _k session token in 1 round-trip.
  const statusSnapshot = await getLatestDpsMarketStatus().catch(() => null);
  const warmTasks: Promise<unknown>[] = [
    getLatestSymbols().catch(() => null),
    getLatestStockChartSeries("KSE100", "1D").catch(() => null),
  ];
  if (statusSnapshot?.uiStatus === "OPEN") {
    warmTasks.push(ensureBulkConstituentQuotes().catch(() => null));
  }
  await Promise.allSettled(warmTasks);
})();
