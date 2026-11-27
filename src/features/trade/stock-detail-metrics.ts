import type { StockChartPoint, StockChartRange } from "./stock-chart-data";
import type { SymbolQuote } from "./trade-data";

const STALE_QUOTE_CHART_GAP_MS = 12 * 60 * 60 * 1000;

export type StockDetailDayRange = {
  lowValue: number;
  highValue: number;
  currentValue: number;
};

export type ResolvedStockDetailMetrics = {
  isQuoteStaleForChart: boolean;
  latestPriceFromChart: number;
  displayPrice: number;
  displayReferenceClose: number;
  displayChange: number;
  displayChangePct: number;
  chartToneValue: number;
  dayRange: StockDetailDayRange | null;
};

export function resolveStockDetailMetrics(options: {
  chartRange: StockChartRange;
  chartPoints: readonly StockChartPoint[];
  chartAsOf: string | null;
  quote: SymbolQuote;
}): ResolvedStockDetailMetrics {
  const { chartRange, chartPoints, chartAsOf, quote } = options;

  const chartFirstPoint = chartPoints[0] ?? null;
  const chartLastPoint =
    chartPoints.length > 0 ? chartPoints[chartPoints.length - 1]! : null;
  const latestPriceFromChart = chartLastPoint?.price ?? 0;

  let isQuoteStaleForChart = false;
  if (chartPoints.length >= 2 && chartAsOf) {
    const chartAsOfMs = new Date(chartAsOf).getTime();
    if (Number.isFinite(chartAsOfMs)) {
      if (!quote.asOf) {
        isQuoteStaleForChart = true;
      } else {
        const quoteAsOfMs = new Date(quote.asOf).getTime();
        if (
          !Number.isFinite(quoteAsOfMs) ||
          chartAsOfMs - quoteAsOfMs > STALE_QUOTE_CHART_GAP_MS
        ) {
          isQuoteStaleForChart = true;
        }
      }
    }
  }

  const displayPrice =
    chartRange === "1D" && latestPriceFromChart > 0
      ? latestPriceFromChart
      : quote.lastPrice > 0
        ? quote.lastPrice
        : latestPriceFromChart;

  let displayReferenceClose = 0;
  if (!isQuoteStaleForChart && quote.previousClose > 0) {
    displayReferenceClose = quote.previousClose;
  } else if (
    !isQuoteStaleForChart &&
    Number.isFinite(quote.lastPrice - quote.change) &&
    quote.lastPrice - quote.change > 0
  ) {
    displayReferenceClose = quote.lastPrice - quote.change;
  } else if (
    chartRange === "1D" &&
    chartPoints.length >= 2 &&
    chartFirstPoint &&
    chartFirstPoint.price > 0
  ) {
    displayReferenceClose = chartFirstPoint.price;
  }

  const displayChange =
    displayReferenceClose > 0
      ? displayPrice - displayReferenceClose
      : isQuoteStaleForChart
        ? 0
        : quote.change;
  const displayChangePct =
    displayReferenceClose > 0
      ? (displayChange / displayReferenceClose) * 100
      : isQuoteStaleForChart
        ? 0
        : quote.changePct;

  const chartToneValue =
    chartRange === "1D"
      ? displayChange
      : chartPoints.length >= 2 && chartFirstPoint && chartLastPoint
        ? chartLastPoint.price - chartFirstPoint.price
        : 0;

  let dayRange: StockDetailDayRange | null = null;
  if (chartRange === "1D" && isQuoteStaleForChart && chartPoints.length >= 2) {
    const chartPrices = chartPoints
      .map((point) => point.price)
      .filter((value) => Number.isFinite(value) && value > 0);
    if (chartPrices.length > 0) {
      const lowValue = Math.min(...chartPrices);
      const highValue = Math.max(...chartPrices);
      const rawCurrent =
        displayPrice > 0 ? displayPrice : latestPriceFromChart || highValue;
      const currentValue = Math.min(highValue, Math.max(lowValue, rawCurrent));
      dayRange = { lowValue, highValue, currentValue };
    }
  } else {
    const possibleValues = [
      quote.lowPrice,
      quote.highPrice,
      displayPrice,
      latestPriceFromChart,
    ].filter((value) => Number.isFinite(value) && value > 0);

    if (possibleValues.length > 0) {
      const lowCandidate =
        quote.lowPrice > 0 ? quote.lowPrice : Math.min(...possibleValues);
      const highCandidate =
        quote.highPrice > 0 ? quote.highPrice : Math.max(...possibleValues);
      const rawLow = Math.min(lowCandidate, highCandidate);
      const rawHigh = Math.max(lowCandidate, highCandidate);
      const rawCurrent =
        displayPrice > 0
          ? displayPrice
          : latestPriceFromChart > 0
            ? latestPriceFromChart
            : rawHigh;
      const lowValue =
        rawCurrent > 0 ? Math.min(rawLow, rawCurrent) : rawLow;
      const highValue =
        rawCurrent > 0 ? Math.max(rawHigh, rawCurrent) : rawHigh;
      dayRange = {
        lowValue,
        highValue,
        currentValue: rawCurrent,
      };
    }
  }

  return {
    isQuoteStaleForChart,
    latestPriceFromChart,
    displayPrice,
    displayReferenceClose,
    displayChange,
    displayChangePct,
    chartToneValue,
    dayRange,
  };
}
