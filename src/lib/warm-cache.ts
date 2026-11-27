import { warmPsxSession } from "@/src/lib/psx-client";
import { getLatestSymbols } from "@/src/features/trade/trade-data";
import { getLatestDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { getLatestStockChartSeries } from "@/src/features/trade/stock-chart-data";

void (async () => {
  await warmPsxSession().catch(() => null);
  void getLatestDpsMarketStatus().catch(() => null);
  void getLatestSymbols().catch(() => null);
  void getLatestStockChartSeries("KSE100", "1D").catch(() => null);
})();
