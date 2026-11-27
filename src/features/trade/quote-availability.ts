import type { PortfolioHolding } from "@/src/features/portfolio/portfolio-data";
import type { SymbolQuote } from "@/src/features/trade/trade-data";

export function hasUsableSymbolQuote(
  quote: SymbolQuote | null | undefined
): boolean {
  return Boolean(
    quote &&
      quote.source !== "fallback" &&
      (quote.asOf !== null || quote.lastPrice > 0 || quote.previousClose > 0)
  );
}

export function hasUsablePortfolioHoldingQuote(
  holding:
    | Pick<
        PortfolioHolding,
        "quoteSource" | "asOf" | "currentPrice" | "previousClose"
      >
    | null
    | undefined
): boolean {
  return Boolean(
    holding &&
      holding.quoteSource !== "fallback" &&
      (holding.asOf !== null ||
        holding.currentPrice > 0 ||
        holding.previousClose > 0)
  );
}

export function hasAnyUsableWatchlistQuotes(
  quotes: readonly (SymbolQuote | null | undefined)[]
): boolean {
  return quotes.some((quote) => hasUsableSymbolQuote(quote));
}

export function areAllQuotesUsable(
  quotes: readonly (SymbolQuote | null | undefined)[]
): boolean {
  return quotes.length > 0 && quotes.every((quote) => hasUsableSymbolQuote(quote));
}
