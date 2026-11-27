import { getSavedTradeOrders } from "@/src/features/trade/trade-orders";
import { getSavedBonusShareRecords } from "@/src/features/bonus-share/bonus-share-records";
import { getCachedDpsMarketStatus } from "@/src/features/market/dps-market-status";
import { getAllPositionSnapshots } from "@/src/features/portfolio/position-ledger";
import {
  deriveSymbolQuoteFromConstituent,
  getCachedSymbols,
  getCachedSymbolQuote,
  getLatestSymbols,
  getLatestSymbolQuote,
  getSymbolQuoteFallback,
  PsxSymbol,
  SymbolQuote,
} from "@/src/features/trade/trade-data";
import {
  ensureBulkConstituentQuotes,
  getCachedConstituentQuote,
  type ParsedConstituentQuoteItem,
} from "@/src/lib/psx-client";

type QuoteMode = "cache" | "latest";

type PositionAccumulator = {
  symbol: string;
  units: number;
  averageBuyPrice: number;
};

export type PortfolioHolding = {
  symbol: string;
  companyName: string;
  sectorName: string;
  units: number;
  averageBuyPrice: number;
  invested: number;
  currentPrice: number;
  previousClose: number;
  highPrice: number;
  lowPrice: number;
  lastVolume: number;
  asOf: string | null;
  marketValue: number;
  priceDiff: number;
  priceDiffPct: number;
  pnl: number;
  pnlPct: number;
  quoteSource: SymbolQuote["source"];
};

async function readQuoteForSymbol(
  symbol: string,
  quoteMode: QuoteMode,
  options?: {
    forceLive?: boolean;
    bulkQuotesMap?: Map<string, ParsedConstituentQuoteItem> | null;
  }
): Promise<SymbolQuote> {
  if (quoteMode === "cache") {
    const cachedQuote = await getCachedSymbolQuote(symbol);
    return cachedQuote ?? getSymbolQuoteFallback(symbol);
  }

  const normalizedSymbol = symbol.trim().toUpperCase();
  const bulkEntry =
    options?.bulkQuotesMap?.get(normalizedSymbol) ??
    (!options?.forceLive ? getCachedConstituentQuote(normalizedSymbol) : null);
  if (bulkEntry && bulkEntry.current > 0) {
    return deriveSymbolQuoteFromConstituent(bulkEntry, "live");
  }

  return getLatestSymbolQuote(normalizedSymbol, {
    forceLive: options?.forceLive === true,
    preferBulkConstituents: options?.forceLive !== true,
  });
}

async function readSymbolsByCode(
  quoteMode: QuoteMode
): Promise<Map<string, PsxSymbol>> {
  const symbols =
    quoteMode === "cache"
      ? await getCachedSymbols()
      : await getLatestSymbols();

  return new Map(
    symbols.map((symbolItem) => [symbolItem.symbol.trim().toUpperCase(), symbolItem])
  );
}

function buildHolding(
  position: PositionAccumulator,
  quote: SymbolQuote,
  symbolMeta: PsxSymbol | undefined
): PortfolioHolding {
  const invested = position.units * position.averageBuyPrice;
  const currentPrice = quote.lastPrice;
  const marketValue = position.units * currentPrice;
  const pnl = marketValue - invested;

  const priceDiff = currentPrice - position.averageBuyPrice;
  const priceDiffPct =
    position.averageBuyPrice === 0
      ? 0
      : (priceDiff / position.averageBuyPrice) * 100;
  const pnlPct = invested === 0 ? 0 : (pnl / invested) * 100;

  return {
    symbol: position.symbol,
    companyName: symbolMeta?.name ?? position.symbol,
    sectorName: symbolMeta?.sectorName ?? "UNKNOWN",
    units: position.units,
    averageBuyPrice: position.averageBuyPrice,
    invested,
    currentPrice,
    previousClose: quote.previousClose,
    highPrice: quote.highPrice,
    lowPrice: quote.lowPrice,
    lastVolume: quote.lastVolume,
    asOf: quote.asOf,
    marketValue,
    priceDiff,
    priceDiffPct,
    pnl,
    pnlPct,
    quoteSource: quote.source,
  };
}

async function getPortfolioHoldingsWithQuoteMode(
  quoteMode: QuoteMode,
  options?: {
    forceLive?: boolean;
  }
): Promise<PortfolioHolding[]> {
  const [savedOrders, bonusShareRecords] = await Promise.all([
    getSavedTradeOrders(),
    getSavedBonusShareRecords(),
  ]);
  const positions = getAllPositionSnapshots(savedOrders, bonusShareRecords);
  if (positions.length === 0) {
    return [];
  }

  const forceLive = options?.forceLive === true;
  let bulkQuotesMap: Map<string, ParsedConstituentQuoteItem> | null = null;
  if (quoteMode === "latest") {
    let shouldFetchBulk = forceLive;
    if (!shouldFetchBulk) {
      try {
        const status = await getCachedDpsMarketStatus();
        shouldFetchBulk = status.uiStatus === "OPEN";
      } catch {
        shouldFetchBulk = true;
      }
    }

    if (shouldFetchBulk) {
      bulkQuotesMap = await ensureBulkConstituentQuotes({ forceLive }).catch(
        () => null
      );
    }
  }

  const symbolMetaByCode = await readSymbolsByCode(quoteMode);

  const quotePairs = await Promise.all(
    positions.map(async (position) => {
      const quote = await readQuoteForSymbol(position.symbol, quoteMode, {
        forceLive,
        bulkQuotesMap,
      });
      return [position, quote] as const;
    })
  );

  return quotePairs
    .map(([position, quote]) =>
      buildHolding(position, quote, symbolMetaByCode.get(position.symbol))
    )
    .sort((firstHolding, secondHolding) =>
      secondHolding.marketValue - firstHolding.marketValue
    );
}

export async function getPortfolioHoldingsWithCachedQuotes(): Promise<PortfolioHolding[]> {
  return getPortfolioHoldingsWithQuoteMode("cache");
}

export async function getPortfolioHoldingsWithLatestQuotes(options?: {
  forceLive?: boolean;
}): Promise<PortfolioHolding[]> {
  return getPortfolioHoldingsWithQuoteMode("latest", options);
}

export type PortfolioHoldingUpdate = {
  symbol: string;
  companyName: string;
  sectorName: string;
  currentPrice: number;
  previousClose: number;
  marketValue: number;
  priceDiff: number;
  priceDiffPct: number;
  pnl: number;
  pnlPct: number;
  asOf: string | null;
  quoteSource: SymbolQuote["source"];
  completedCount: number;
  totalCount: number;
};

export async function streamLatestPortfolioHoldings(
  onHoldingUpdate: (holding: PortfolioHoldingUpdate) => void,
  onComplete: (holdings: PortfolioHolding[]) => void,
  options?: {
    forceLive?: boolean;
  },
): Promise<void> {
  const forceLive = options?.forceLive === true;
  const [savedOrders, bonusShareRecords, symbolMetaByCode] = await Promise.all([
    getSavedTradeOrders(),
    getSavedBonusShareRecords(),
    readSymbolsByCode("latest"),
  ]);

  const positions = getAllPositionSnapshots(savedOrders, bonusShareRecords);
  if (positions.length === 0) {
    onComplete([]);
    return;
  }

  let bulkQuotesMap: Map<string, ParsedConstituentQuoteItem> | null = null;
  let shouldFetchBulk = forceLive;
  if (!shouldFetchBulk) {
    try {
      const marketStatus = await getCachedDpsMarketStatus();
      shouldFetchBulk = marketStatus.uiStatus === "OPEN";
    } catch {
      shouldFetchBulk = true;
    }
  }
  if (shouldFetchBulk) {
    bulkQuotesMap = await ensureBulkConstituentQuotes({ forceLive }).catch(
      () => null
    );
  }

  const completedHoldings: PortfolioHolding[] = [];
  let completedCount = 0;
  const totalCount = positions.length;

  await Promise.all(
    positions.map(async (position) => {
      const quote = await readQuoteForSymbol(position.symbol, "latest", {
        forceLive,
        bulkQuotesMap,
      });
      const holding = buildHolding(
        position,
        quote,
        symbolMetaByCode.get(position.symbol),
      );
      completedHoldings.push(holding);
      completedCount += 1;
      onHoldingUpdate({
        symbol: holding.symbol,
        companyName: holding.companyName,
        sectorName: holding.sectorName,
        currentPrice: holding.currentPrice,
        previousClose: holding.previousClose,
        marketValue: holding.marketValue,
        priceDiff: holding.priceDiff,
        priceDiffPct: holding.priceDiffPct,
        pnl: holding.pnl,
        pnlPct: holding.pnlPct,
        asOf: holding.asOf,
        quoteSource: holding.quoteSource,
        completedCount,
        totalCount,
      });
    }),
  );

  completedHoldings.sort(
    (firstHolding, secondHolding) =>
      secondHolding.marketValue - firstHolding.marketValue,
  );
  onComplete(completedHoldings);
}

export async function getPortfolioHoldingBySymbol(
  symbol: string
): Promise<PortfolioHolding | null> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }

  const latestHoldings = await getPortfolioHoldingsWithLatestQuotes();
  const directMatch = latestHoldings.find(
    (holding) => holding.symbol === normalizedSymbol
  );
  if (directMatch) {
    return directMatch;
  }

  const cachedHoldings = await getPortfolioHoldingsWithCachedQuotes();
  return (
    cachedHoldings.find((holding) => holding.symbol === normalizedSymbol) ?? null
  );
}
