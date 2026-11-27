import { describe, expect, it } from "bun:test";
import { resolveStockDetailMetrics } from "./stock-detail-metrics";
import type { SymbolQuote } from "./trade-data";

describe("stock-detail-metrics", () => {
  it("prevents bogus +9.7% green header vs red 1D chart when quote cache is stale (Oct 26 quote + Nov 27 chart)", () => {
    const staleQuote: SymbolQuote = {
      symbol: "LUCK",
      lastPrice: 386.16,
      previousClose: 386.16,
      highPrice: 394.5,
      lowPrice: 386.16,
      change: 0,
      changePct: 0,
      lastVolume: 23400,
      totalVolume: 23400,
      asOf: "2026-10-26T10:18:00.000Z",
      source: "cache",
    };

    const nov27ChartPoints = [
      { timestamp: Date.parse("2026-11-27T04:30:00.000Z"), price: 428.0 },
      { timestamp: Date.parse("2026-11-27T06:30:00.000Z"), price: 425.0 },
      { timestamp: Date.parse("2026-11-27T10:30:00.000Z"), price: 423.61 },
    ];

    const resolved = resolveStockDetailMetrics({
      chartRange: "1D",
      chartPoints: nov27ChartPoints,
      chartAsOf: "2026-11-27T10:30:00.000Z",
      quote: staleQuote,
    });

    expect(resolved.isQuoteStaleForChart).toBe(true);
    expect(resolved.displayPrice).toBe(423.61);
    expect(resolved.displayReferenceClose).toBe(428.0);
    expect(resolved.displayChange).toBeLessThan(0);
    expect(resolved.displayChangePct).toBeLessThan(0);
    // Header change and 1D chart line tone must match sign!
    expect(Math.sign(resolved.chartToneValue)).toBe(
      Math.sign(resolved.displayChange)
    );
    expect(resolved.dayRange).toEqual({
      lowValue: 423.61,
      highValue: 428.0,
      currentValue: 423.61,
    });
  });

  it("matches 1D chart line color (green) with header positive gain on gap-up even if intraday dips from open", () => {
    const freshQuote: SymbolQuote = {
      symbol: "LUCK",
      lastPrice: 423.61,
      previousClose: 415.0,
      highPrice: 428.0,
      lowPrice: 420.0,
      change: 8.61,
      changePct: 2.07,
      lastVolume: 50000,
      totalVolume: 500000,
      asOf: "2026-11-27T10:30:00.000Z",
      source: "live",
    };

    const intradayPoints = [
      { timestamp: Date.parse("2026-11-27T04:30:00.000Z"), price: 428.0 },
      { timestamp: Date.parse("2026-11-27T10:30:00.000Z"), price: 423.61 },
    ];

    const resolved = resolveStockDetailMetrics({
      chartRange: "1D",
      chartPoints: intradayPoints,
      chartAsOf: "2026-11-27T10:30:00.000Z",
      quote: freshQuote,
    });

    expect(resolved.isQuoteStaleForChart).toBe(false);
    expect(resolved.displayChange).toBeCloseTo(8.61, 2);
    expect(resolved.chartToneValue).toBeCloseTo(8.61, 2);
    expect(resolved.chartToneValue).toBeGreaterThan(0);
  });

  it("computes multi-day chartToneValue from range endpoints", () => {
    const quote: SymbolQuote = {
      symbol: "OGDC",
      lastPrice: 310,
      previousClose: 308,
      highPrice: 312,
      lowPrice: 307,
      change: 2,
      changePct: 0.65,
      lastVolume: 1000,
      totalVolume: 10000,
      asOf: "2026-11-27T10:30:00.000Z",
      source: "live",
    };

    const resolved = resolveStockDetailMetrics({
      chartRange: "1Y",
      chartPoints: [
        { timestamp: 1, price: 200 },
        { timestamp: 2, price: 310 },
      ],
      chartAsOf: "2026-11-27T10:30:00.000Z",
      quote,
    });

    expect(resolved.chartToneValue).toBe(110);
    expect(resolved.displayPrice).toBe(310);
  });
});
