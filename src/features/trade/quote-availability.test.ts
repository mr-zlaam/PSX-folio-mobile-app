import { describe, expect, it } from "bun:test";
import {
  areAllQuotesUsable,
  hasAnyUsableWatchlistQuotes,
  hasUsablePortfolioHoldingQuote,
  hasUsableSymbolQuote,
} from "@/src/features/trade/quote-availability";
import type { SymbolQuote } from "@/src/features/trade/trade-data";

function makeQuote(overrides?: Partial<SymbolQuote>): SymbolQuote {
  return {
    symbol: "LUCK",
    lastPrice: 436.77,
    change: 5.2,
    changePct: 1.2,
    highPrice: 440,
    lowPrice: 430,
    previousClose: 431.57,
    lastVolume: 120000,
    totalVolume: 250000,
    asOf: "2026-11-27T11:30:00.000Z",
    source: "live",
    ...overrides,
  };
}

describe("quote-availability", () => {
  it("treats fallback quotes with zeroes as unusable even when inspected", () => {
    expect(hasUsableSymbolQuote(null)).toBe(false);
    expect(hasUsableSymbolQuote(undefined)).toBe(false);
    expect(
      hasUsableSymbolQuote(
        makeQuote({
          lastPrice: 0,
          previousClose: 0,
          asOf: null,
          source: "fallback",
        })
      )
    ).toBe(false);
    expect(
      hasUsableSymbolQuote(
        makeQuote({
          lastPrice: 100,
          source: "fallback",
        })
      )
    ).toBe(false);
  });

  it("treats live or cached quotes with timestamp or positive price/ldcp as usable", () => {
    expect(hasUsableSymbolQuote(makeQuote({ source: "live" }))).toBe(true);
    expect(
      hasUsableSymbolQuote(
        makeQuote({
          source: "cache",
          lastPrice: 0,
          previousClose: 410,
          asOf: null,
        })
      )
    ).toBe(true);
    expect(
      hasUsableSymbolQuote(
        makeQuote({
          source: "cache",
          lastPrice: 0,
          previousClose: 0,
          asOf: "2026-11-27T11:30:00.000Z",
        })
      )
    ).toBe(true);
    expect(
      hasUsableSymbolQuote(
        makeQuote({
          source: "cache",
          lastPrice: 0,
          previousClose: 0,
          asOf: null,
        })
      )
    ).toBe(false);
  });

  it("validates portfolio holding quote usability", () => {
    expect(
      hasUsablePortfolioHoldingQuote({
        quoteSource: "fallback",
        asOf: null,
        currentPrice: 0,
        previousClose: 0,
      })
    ).toBe(false);

    expect(
      hasUsablePortfolioHoldingQuote({
        quoteSource: "cache",
        asOf: "2026-11-27T11:30:00.000Z",
        currentPrice: 184.94,
        previousClose: 185.3,
      })
    ).toBe(true);

    expect(
      hasUsablePortfolioHoldingQuote({
        quoteSource: "live",
        asOf: null,
        currentPrice: 0,
        previousClose: 82,
      })
    ).toBe(true);
  });

  it("checks mixed watchlist quote arrays accurately", () => {
    const fallback = makeQuote({
      symbol: "SLM",
      lastPrice: 0,
      previousClose: 0,
      asOf: null,
      source: "fallback",
    });
    const cached = makeQuote({ symbol: "LUCK", source: "cache" });

    expect(hasAnyUsableWatchlistQuotes([fallback, fallback])).toBe(false);
    expect(hasAnyUsableWatchlistQuotes([fallback, cached])).toBe(true);

    expect(areAllQuotesUsable([])).toBe(false);
    expect(areAllQuotesUsable([fallback, cached])).toBe(false);
    expect(areAllQuotesUsable([cached, makeQuote({ symbol: "MLCF" })])).toBe(
      true
    );
  });
});
