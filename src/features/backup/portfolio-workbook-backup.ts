import { File as ExpoFile } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import {
  decodeUtf8Bytes,
  isZipArchiveBytes,
  parseXlsxArchiveTables,
  XlsxSheetTable,
} from "@/src/features/backup/xlsx-reader";
import {
  BonusShareRecord,
  getSavedBonusShareRecords,
  replaceSavedBonusShareRecords,
} from "@/src/features/bonus-share/bonus-share-records";
import {
  DepositRecord,
  getSavedDepositRecords,
  replaceSavedDepositRecords,
} from "@/src/features/deposit/deposit-records";
import {
  DividendRecord,
  getSavedDividendRecords,
  replaceSavedDividendRecords,
} from "@/src/features/dividend/dividend-records";
import { getPortfolioHoldingsWithCachedQuotes } from "@/src/features/portfolio/portfolio-data";
import { getCashLedgerSnapshot } from "@/src/features/trade/cash-ledger";
import { emitPortfolioReset } from "@/src/features/trade/trade-events";
import {
  TradeOrderRecord,
  getSavedTradeOrders,
  replaceSavedTradeOrders,
} from "@/src/features/trade/trade-orders";

type RawEntity = "meta" | "trade" | "deposit" | "dividend" | "bonus";

type RawColumn =
  | "entity"
  | "id"
  | "createdAt"
  | "occurredAt"
  | "symbol"
  | "side"
  | "price"
  | "units"
  | "brokerMode"
  | "brokerName"
  | "brokerFeeType"
  | "brokerFeeValue"
  | "brokerFeePct"
  | "amount"
  | "note"
  | "shares"
  | "dividendPerShare"
  | "taxDeductionPct"
  | "taxDeductionAmount"
  | "zakatAmount"
  | "grossAmount"
  | "finalAmount"
  | "taxpayerProfile";

export type RawRow = Partial<Record<RawColumn, string>> & {
  entity?: RawEntity;
};

type BackupSnapshot = {
  exportedAt: string;
  trades: TradeOrderRecord[];
  deposits: DepositRecord[];
  dividends: DividendRecord[];
  bonuses: BonusShareRecord[];
  holdings: Awaited<ReturnType<typeof getPortfolioHoldingsWithCachedQuotes>>;
  freeCash: number;
};

export type WorkbookImportSummary = {
  trades: number;
  deposits: number;
  dividends: number;
  bonuses: number;
};

export type WorkbookExportSummary = {
  fileUri: string;
  fileName: string;
  rows: number;
};

export type BackupFileSource = {
  uri: string;
  base64?: string | null;
  file?: {
    arrayBuffer?: () => Promise<ArrayBuffer>;
    text?: () => Promise<string>;
  } | null;
};

const RAW_COLUMNS: readonly RawColumn[] = [
  "entity",
  "id",
  "createdAt",
  "occurredAt",
  "symbol",
  "side",
  "price",
  "units",
  "brokerMode",
  "brokerName",
  "brokerFeeType",
  "brokerFeeValue",
  "brokerFeePct",
  "amount",
  "note",
  "shares",
  "dividendPerShare",
  "taxDeductionPct",
  "taxDeductionAmount",
  "zakatAmount",
  "grossAmount",
  "finalAmount",
  "taxpayerProfile",
] as const;

const WORKBOOK_SCHEMA_VERSION = "3";

function normalizeSymbol(value: string): string {
  return value.trim().toUpperCase();
}

function parseFiniteNumber(value: string): number | null {
  const trimmedValue = value
    .trim()
    .replace(/,/g, "")
    .replace(/^pkr\s*/i, "")
    .replace(/%$/, "")
    .trim();
  if (trimmedValue.length === 0) {
    return null;
  }

  const parsedValue = Number(trimmedValue);
  if (!Number.isFinite(parsedValue)) {
    return null;
  }

  return parsedValue;
}

function normalizeDateString(rawValue: string, fallbackIso: string): string {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0 || trimmed === "-") {
    return fallbackIso;
  }

  const directTime = Date.parse(trimmed);
  if (!Number.isNaN(directTime)) {
    return new Date(directTime).toISOString();
  }

  // Excel serial date number (e.g. 46167 or 46167.61534)
  const numericSerial = Number(trimmed);
  if (
    Number.isFinite(numericSerial) &&
    numericSerial > 20000 &&
    numericSerial < 90000
  ) {
    const utcMs = Math.round((numericSerial - 25569) * 86400 * 1000);
    const serialDate = new Date(utcMs);
    if (!Number.isNaN(serialDate.getTime())) {
      return serialDate.toISOString();
    }
  }

  // Handle en-PK locale format like "25 May 2026, 02:46 pm" or "25/05/2026"
  const cleaned = trimmed.replace(/\s+/g, " ").replace(/,/g, "");
  const fallbackTime = Date.parse(cleaned);
  if (!Number.isNaN(fallbackTime)) {
    return new Date(fallbackTime).toISOString();
  }

  return fallbackIso;
}

function escapeHtml(rawValue: string): string {
  return rawValue
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function decodeHtml(rawValue: string): string {
  return rawValue
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, code) => {
      const parsedCode = Number(code);
      return Number.isFinite(parsedCode) ? String.fromCharCode(parsedCode) : "";
    });
}

function formatDateTime(value: string | null): string {
  if (!value) {
    return "-";
  }

  const parsedDate = new Date(value);
  if (Number.isNaN(parsedDate.getTime())) {
    return "-";
  }

  return parsedDate.toLocaleString("en-PK", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDate(value: string | null): string {
  if (!value) {
    return "-";
  }

  const parsedDate = new Date(value);
  if (Number.isNaN(parsedDate.getTime())) {
    return "-";
  }

  return parsedDate.toLocaleDateString("en-PK", {
    year: "numeric",
    month: "short",
    day: "2-digit",
  });
}

function formatFixed(value: number, digits = 2): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return value.toFixed(digits);
}

function formatInt(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return Math.round(value).toString();
}

async function readBackupSnapshot(): Promise<BackupSnapshot> {
  const [trades, deposits, dividends, bonuses, holdings, cashLedger] =
    await Promise.all([
      getSavedTradeOrders(),
      getSavedDepositRecords(),
      getSavedDividendRecords(),
      getSavedBonusShareRecords(),
      getPortfolioHoldingsWithCachedQuotes(),
      getCashLedgerSnapshot(),
    ]);

  return {
    exportedAt: new Date().toISOString(),
    trades,
    deposits,
    dividends,
    bonuses,
    holdings,
    freeCash: cashLedger.availableCash,
  };
}

function buildRawRows(snapshot: BackupSnapshot): RawRow[] {
  const rows: RawRow[] = [];

  rows.push({
    entity: "meta",
    note: "schemaVersion",
    amount: WORKBOOK_SCHEMA_VERSION,
  });
  rows.push({
    entity: "meta",
    note: "exportedAt",
    amount: snapshot.exportedAt,
  });

  for (const trade of snapshot.trades) {
    rows.push({
      entity: "trade",
      id: trade.id,
      createdAt: trade.createdAt,
      occurredAt: trade.tradedAt,
      symbol: trade.symbol,
      side: trade.side,
      price: String(trade.price),
      units: String(trade.units),
      brokerMode: trade.brokerMode,
      brokerName: trade.brokerName ?? "",
      brokerFeeType: trade.brokerFeeType,
      brokerFeeValue:
        typeof trade.brokerFeeValue === "number" ? String(trade.brokerFeeValue) : "",
      brokerFeePct:
        trade.brokerFeeType === "percentage" &&
        typeof trade.brokerFeeValue === "number"
          ? String(trade.brokerFeeValue)
          : "",
    });
  }

  for (const deposit of snapshot.deposits) {
    rows.push({
      entity: "deposit",
      id: deposit.id,
      createdAt: deposit.createdAt,
      occurredAt: deposit.depositedAt,
      amount: String(deposit.amount),
      note: deposit.note ?? "",
    });
  }

  for (const dividend of snapshot.dividends) {
    rows.push({
      entity: "dividend",
      id: dividend.id,
      createdAt: dividend.createdAt,
      occurredAt: dividend.dividendDate,
      symbol: dividend.symbol,
      shares: String(dividend.shares),
      dividendPerShare: String(dividend.dividendPerShare),
      taxDeductionPct: String(dividend.taxDeductionPct),
      taxDeductionAmount: String(dividend.taxDeductionAmount),
      zakatAmount: String(dividend.zakatAmount),
      grossAmount: String(dividend.grossAmount),
      finalAmount: String(dividend.finalAmount),
      taxpayerProfile: dividend.taxpayerProfile,
    });
  }

  for (const bonus of snapshot.bonuses) {
    rows.push({
      entity: "bonus",
      id: bonus.id,
      createdAt: bonus.createdAt,
      occurredAt: bonus.awardedAt,
      symbol: bonus.symbol,
      units: String(bonus.units),
    });
  }

  return rows;
}

function buildWorkbookHtml(snapshot: BackupSnapshot, rawRows: RawRow[]): string {
  const totalInvested = snapshot.holdings.reduce(
    (sum, holding) => sum + holding.invested,
    0
  );
  const totalMarketValue = snapshot.holdings.reduce(
    (sum, holding) => sum + holding.marketValue,
    0
  );
  const totalValue = totalMarketValue + snapshot.freeCash;
  const pnl = totalValue - totalInvested;
  const pnlPct = totalInvested > 0 ? (pnl / totalInvested) * 100 : 0;
  const latestAsOf = snapshot.holdings
    .map((holding) => holding.asOf)
    .filter((asOf): asOf is string => typeof asOf === "string")
    .sort((first, second) => new Date(second).getTime() - new Date(first).getTime())[0];

  const transactionRows = [
    ...snapshot.trades.map((trade) => ({
      type: "Trade",
      side: trade.side.toUpperCase(),
      symbol: trade.symbol,
      dateTime: trade.tradedAt,
      quantity: formatInt(trade.units),
      price: formatFixed(trade.price),
      amount:
        trade.side === "buy"
          ? formatFixed(-(trade.price * trade.units))
          : formatFixed(trade.price * trade.units),
      note:
        trade.brokerName?.trim().length
          ? `${trade.brokerName} (${trade.brokerMode})`
          : trade.brokerMode,
    })),
    ...snapshot.deposits.map((deposit) => ({
      type: "Deposit",
      side: "",
      symbol: "CASH",
      dateTime: deposit.depositedAt,
      quantity: "",
      price: "",
      amount: formatFixed(deposit.amount),
      note: deposit.note ?? "",
    })),
    ...snapshot.dividends.map((dividend) => ({
      type: "Dividend",
      side: "",
      symbol: dividend.symbol,
      dateTime: dividend.dividendDate,
      quantity: formatInt(dividend.shares),
      price: formatFixed(dividend.dividendPerShare),
      amount: formatFixed(dividend.finalAmount),
      note: `Tax ${formatFixed(dividend.taxDeductionPct, 2)}%`,
    })),
    ...snapshot.bonuses.map((bonus) => ({
      type: "Bonus",
      side: "",
      symbol: bonus.symbol,
      dateTime: bonus.awardedAt,
      quantity: formatInt(bonus.units),
      price: "",
      amount: "0.00",
      note: "Bonus Shares",
    })),
  ].sort(
    (first, second) =>
      new Date(second.dateTime).getTime() - new Date(first.dateTime).getTime()
  );

  const summaryTable = `
    <h2>Portfolio Summary</h2>
    <table>
      <thead>
        <tr>
          <th>Portfolio Name</th>
          <th>Total Value (PKR)</th>
          <th>Total Invested (PKR)</th>
          <th>Market Value (PKR)</th>
          <th>Free Cash (PKR)</th>
          <th>P&amp;L (PKR)</th>
          <th>P&amp;L %</th>
          <th>Holdings Count</th>
          <th>Last Updated</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Personal</td>
          <td>${formatFixed(totalValue)}</td>
          <td>${formatFixed(totalInvested)}</td>
          <td>${formatFixed(totalMarketValue)}</td>
          <td>${formatFixed(snapshot.freeCash)}</td>
          <td>${formatFixed(pnl)}</td>
          <td>${formatFixed(pnlPct)}</td>
          <td>${snapshot.holdings.length}</td>
          <td>${formatDate(latestAsOf ?? snapshot.exportedAt)}</td>
        </tr>
      </tbody>
    </table>
  `;

  const holdingsTable = `
    <h2>Holdings</h2>
    <table>
      <thead>
        <tr>
          <th>Symbol</th>
          <th>Company</th>
          <th>Sector</th>
          <th>Units</th>
          <th>Avg Buy Price</th>
          <th>Current Price</th>
          <th>Invested (PKR)</th>
          <th>Market Value (PKR)</th>
          <th>P&amp;L (PKR)</th>
          <th>Return %</th>
          <th>Quote Time</th>
        </tr>
      </thead>
      <tbody>
        ${
          snapshot.holdings.length === 0
            ? `
              <tr>
                <td colspan="11">No holdings available</td>
              </tr>
            `
            : snapshot.holdings
                .map(
                  (holding) => `
                    <tr>
                      <td>${escapeHtml(holding.symbol)}</td>
                      <td>${escapeHtml(holding.companyName)}</td>
                      <td>${escapeHtml(holding.sectorName)}</td>
                      <td>${formatFixed(holding.units, 4)}</td>
                      <td>${formatFixed(holding.averageBuyPrice)}</td>
                      <td>${formatFixed(holding.currentPrice)}</td>
                      <td>${formatFixed(holding.invested)}</td>
                      <td>${formatFixed(holding.marketValue)}</td>
                      <td>${formatFixed(holding.pnl)}</td>
                      <td>${formatFixed(holding.pnlPct)}</td>
                      <td>${escapeHtml(formatDateTime(holding.asOf))}</td>
                    </tr>
                  `
                )
                .join("")
        }
      </tbody>
    </table>
  `;

  const transactionsTable = `
    <h2>Transactions</h2>
    <table>
      <thead>
        <tr>
          <th>Type</th>
          <th>Side</th>
          <th>Symbol</th>
          <th>Date Time</th>
          <th>Quantity</th>
          <th>Price (PKR)</th>
          <th>Amount (PKR)</th>
          <th>Note</th>
        </tr>
      </thead>
      <tbody>
        ${
          transactionRows.length === 0
            ? `
              <tr>
                <td colspan="8">No transactions available</td>
              </tr>
            `
            : transactionRows
                .map(
                  (transaction) => `
                    <tr>
                      <td>${escapeHtml(transaction.type)}</td>
                      <td>${escapeHtml(transaction.side)}</td>
                      <td>${escapeHtml(transaction.symbol)}</td>
                      <td>${escapeHtml(formatDateTime(transaction.dateTime))}</td>
                      <td>${escapeHtml(transaction.quantity)}</td>
                      <td>${escapeHtml(transaction.price)}</td>
                      <td>${escapeHtml(transaction.amount)}</td>
                      <td>${escapeHtml(transaction.note)}</td>
                    </tr>
                  `
                )
                .join("")
        }
      </tbody>
    </table>
  `;

  const rawTable = `
    <div id="psx-backup-raw-wrap" style="display:none;">
      <table id="psx-backup-raw">
        <thead>
          <tr>
            ${RAW_COLUMNS.map((column) => `<th>${escapeHtml(column)}</th>`).join("")}
          </tr>
        </thead>
        <tbody>
          ${rawRows
            .map(
              (row) => `
                <tr>
                  ${RAW_COLUMNS.map((column) =>
                    `<td>${escapeHtml(row[column] ?? "")}</td>`
                  ).join("")}
                </tr>
              `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="generator" content="PSX Portfolio Backup Workbook" />
    <style>
      body { font-family: Calibri, Arial, sans-serif; font-size: 12px; color: #0F172A; margin: 14px; }
      h1 { margin: 0 0 8px; font-size: 24px; color: #111827; }
      h2 { margin: 18px 0 8px; font-size: 16px; color: #111827; }
      .meta { color: #475569; margin-bottom: 6px; }
      table { border-collapse: collapse; width: 100%; margin-bottom: 14px; table-layout: fixed; }
      th, td { border: 1px solid #CBD5E1; padding: 6px 8px; text-align: left; vertical-align: top; word-wrap: break-word; }
      th { background: #E2E8F0; font-weight: 700; color: #0F172A; }
      tr:nth-child(even) td { background: #F8FAFC; }
    </style>
  </head>
  <body>
    <h1>PSX Portfolio Backup</h1>
    <div class="meta">Exported At: ${escapeHtml(formatDateTime(snapshot.exportedAt))}</div>
    <div class="meta">Schema Version: ${escapeHtml(WORKBOOK_SCHEMA_VERSION)}</div>
    ${summaryTable}
    ${holdingsTable}
    ${transactionsTable}
    ${rawTable}
  </body>
</html>`;
}

type ParsedBackupData = {
  trades: TradeOrderRecord[];
  deposits: DepositRecord[];
  dividends: DividendRecord[];
  bonuses: BonusShareRecord[];
};

function parseHtmlTableRows(tableInnerHtml: string): string[][] {
  const rowMatches = tableInnerHtml.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
  const rows: string[][] = [];

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) ?? [];
    const cells = cellMatches.map((cellHtml) => {
      const innerValue = cellHtml
        .replace(/^<t[dh][^>]*>/i, "")
        .replace(/<\/t[dh]>$/i, "")
        .replace(/<[^>]+>/g, "");
      return decodeHtml(innerValue).trim();
    });

    if (cells.some((cell) => cell.length > 0)) {
      rows.push(cells);
    }
  }

  return rows;
}

function parseRawTableFromWorkbookHtml(workbookHtml: string): string[][] {
  const tableMatch = workbookHtml.match(
    /<table[^>]*id=["']psx-backup-raw["'][^>]*>([\s\S]*?)<\/table>/i
  );
  if (!tableMatch?.[1]) {
    throw new Error("Backup data table not found in workbook file.");
  }

  const rows = parseHtmlTableRows(tableMatch[1]);
  if (rows.length < 1) {
    throw new Error("Workbook backup is empty.");
  }

  return rows;
}

function parseAllTablesFromHtmlOrXml(content: string): XlsxSheetTable[] {
  const tables: XlsxSheetTable[] = [];

  // HTML <table> blocks
  const htmlTableRegex = /<table\b([^>]*)>([\s\S]*?)<\/table>/gi;
  let match = htmlTableRegex.exec(content);
  let tableIdx = 1;
  while (match !== null) {
    const attrs = match[1] ?? "";
    const idMatch = attrs.match(/\bid=["']([^"']+)["']/i);
    const rows = parseHtmlTableRows(match[2] ?? "");
    if (rows.length > 0) {
      tables.push({
        name: idMatch?.[1] ?? `html_table_${tableIdx}`,
        rows,
      });
      tableIdx += 1;
    }
    match = htmlTableRegex.exec(content);
  }

  // SpreadsheetML XML <Worksheet><Table><Row><Cell><Data> blocks
  if (tables.length === 0 && /<(?:ss:)?Worksheet\b/i.test(content)) {
    const wsRegex =
      /<(?:ss:)?Worksheet\b([^>]*)>([\s\S]*?)<\/(?:ss:)?Worksheet>/gi;
    let wsMatch = wsRegex.exec(content);
    let wsIdx = 1;
    while (wsMatch !== null) {
      const wsAttrs = wsMatch[1] ?? "";
      const wsName =
        wsAttrs.match(/\b(?:ss:)?Name=["']([^"']+)["']/i)?.[1] ??
        `xml_sheet_${wsIdx}`;
      const wsBody = wsMatch[2] ?? "";
      const rowMatches =
        wsBody.match(/<(?:ss:)?Row\b[^>]*>[\s\S]*?<\/(?:ss:)?Row>/gi) ?? [];
      const rows: string[][] = [];

      for (const rowBlock of rowMatches) {
        const cellMatches =
          rowBlock.match(/<(?:ss:)?Cell\b[^>]*>[\s\S]*?<\/(?:ss:)?Cell>/gi) ??
          [];
        const rowCells: string[] = [];
        let colCursor = 0;
        for (const cellBlock of cellMatches) {
          const idxAttr = cellBlock.match(/\b(?:ss:)?Index=["'](\d+)["']/i);
          if (idxAttr?.[1]) {
            const targetCol = Math.max(0, Number.parseInt(idxAttr[1], 10) - 1);
            while (rowCells.length < targetCol) {
              rowCells.push("");
            }
            colCursor = targetCol;
          }
          const dataMatch = cellBlock.match(
            /<(?:ss:)?Data\b[^>]*>([\s\S]*?)<\/(?:ss:)?Data>/i
          );
          const cellText = dataMatch?.[1]
            ? decodeHtml(dataMatch[1].replace(/<[^>]+>/g, "")).trim()
            : "";
          rowCells[colCursor] = cellText;
          colCursor += 1;
        }
        if (rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
      }

      if (rows.length > 0) {
        tables.push({ name: wsName, rows });
        wsIdx += 1;
      }
      wsMatch = wsRegex.exec(content);
    }
  }

  return tables;
}

function normalizeHeaderKey(value: string): string {
  return value
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseFlatRows(parsedRows: string[][]): ParsedBackupData {
  if (parsedRows.length === 0) {
    return { trades: [], deposits: [], dividends: [], bonuses: [] };
  }

  let headerRowIndex = 0;
  for (let i = 0; i < parsedRows.length; i += 1) {
    const normalizedRow = parsedRows[i]!.map(normalizeHeaderKey);
    if (
      normalizedRow.includes("entity") &&
      (normalizedRow.includes("symbol") ||
        normalizedRow.includes("occurredat") ||
        normalizedRow.includes("amount"))
    ) {
      headerRowIndex = i;
      break;
    }
  }

  const headerCells = parsedRows[headerRowIndex]!.map(normalizeHeaderKey);
  const columnIndex = new Map<string, number>();
  headerCells.forEach((column, index) => {
    if (column.length > 0 && !columnIndex.has(column)) {
      columnIndex.set(column, index);
    }
  });

  const getCell = (row: string[], ...candidates: string[]): string => {
    for (const candidate of candidates) {
      const index = columnIndex.get(normalizeHeaderKey(candidate));
      if (typeof index === "number") {
        const val = row[index];
        if (typeof val === "string" && val.trim().length > 0) {
          return val.trim();
        }
      }
    }
    return "";
  };

  const nowIso = new Date().toISOString();
  const trades: TradeOrderRecord[] = [];
  const deposits: DepositRecord[] = [];
  const dividends: DividendRecord[] = [];
  const bonuses: BonusShareRecord[] = [];

  for (
    let rowIndex = headerRowIndex + 1;
    rowIndex < parsedRows.length;
    rowIndex += 1
  ) {
    const row = parsedRows[rowIndex]!;
    const entityValue = getCell(row, "entity", "type")
      .trim()
      .toLowerCase();

    if (entityValue === "trade") {
      const symbol = normalizeSymbol(getCell(row, "symbol", "ticker"));
      const sideRaw = getCell(row, "side", "action").toLowerCase();
      const side: "buy" | "sell" | null =
        sideRaw === "buy" || sideRaw === "b"
          ? "buy"
          : sideRaw === "sell" || sideRaw === "s"
            ? "sell"
            : null;
      const price = parseFiniteNumber(
        getCell(row, "price", "avgBuyPrice", "averageBuyPrice")
      );
      const units = parseFiniteNumber(
        getCell(row, "units", "shares", "quantity", "qty")
      );

      if (
        symbol.length === 0 ||
        side === null ||
        price === null ||
        price <= 0 ||
        units === null ||
        units <= 0
      ) {
        continue;
      }

      const tradedAt = normalizeDateString(
        getCell(row, "occurredAt", "tradedAt", "dateTime", "date"),
        nowIso
      );
      const createdAt = normalizeDateString(
        getCell(row, "createdAt"),
        tradedAt
      );
      const id =
        getCell(row, "id") ||
        `trade_import_${Date.now()}_${rowIndex}`;
      const brokerModeRaw = getCell(row, "brokerMode").toLowerCase();
      const brokerMode: "saved" | "custom" =
        brokerModeRaw === "custom" ? "custom" : "saved";
      const brokerNameRaw = getCell(row, "brokerName");
      const brokerFeeTypeRaw = getCell(row, "brokerFeeType").toLowerCase();
      const brokerFeeValueRaw = parseFiniteNumber(
        getCell(row, "brokerFeeValue")
      );
      const brokerFeePct = parseFiniteNumber(getCell(row, "brokerFeePct"));
      const brokerFeeType: "fixed" | "percentage" =
        brokerFeeTypeRaw === "fixed" ? "fixed" : "percentage";
      const brokerFeeValue =
        brokerFeeValueRaw === null
          ? brokerFeePct === null
            ? 0
            : brokerFeePct
          : brokerFeeValueRaw;

      trades.push({
        id,
        createdAt,
        tradedAt,
        symbol,
        side,
        price,
        units: Math.round(units),
        brokerMode,
        brokerName: brokerNameRaw.length > 0 ? brokerNameRaw : null,
        brokerFeeType,
        brokerFeeValue,
      });
      continue;
    }

    if (entityValue === "deposit") {
      const amount = parseFiniteNumber(getCell(row, "amount", "value"));
      if (amount === null || amount <= 0) {
        continue;
      }

      const depositedAt = normalizeDateString(
        getCell(row, "occurredAt", "depositedAt", "dateTime", "date"),
        nowIso
      );
      const createdAt = normalizeDateString(
        getCell(row, "createdAt"),
        depositedAt
      );
      const id =
        getCell(row, "id") ||
        `deposit_import_${Date.now()}_${rowIndex}`;
      const noteRaw = getCell(row, "note", "notes", "description");

      deposits.push({
        id,
        createdAt,
        depositedAt,
        amount,
        note: noteRaw.length > 0 ? noteRaw : null,
      });
      continue;
    }

    if (entityValue === "dividend") {
      const symbol = normalizeSymbol(getCell(row, "symbol", "ticker"));
      const shares = parseFiniteNumber(
        getCell(row, "shares", "units", "quantity", "qty")
      );
      const dividendPerShare = parseFiniteNumber(
        getCell(row, "dividendPerShare", "dps", "price")
      );

      if (
        symbol.length === 0 ||
        shares === null ||
        shares <= 0 ||
        dividendPerShare === null ||
        dividendPerShare <= 0
      ) {
        continue;
      }

      const computedGross = shares * dividendPerShare;
      const grossAmount =
        parseFiniteNumber(getCell(row, "grossAmount")) ?? computedGross;
      const taxDeductionPct =
        parseFiniteNumber(getCell(row, "taxDeductionPct", "taxPct")) ?? 15;
      const taxDeductionAmount =
        parseFiniteNumber(getCell(row, "taxDeductionAmount", "taxAmount")) ??
        (grossAmount * taxDeductionPct) / 100;
      const zakatAmount =
        parseFiniteNumber(getCell(row, "zakatAmount", "zakat")) ?? 0;
      const finalAmount =
        parseFiniteNumber(getCell(row, "finalAmount", "amount", "netAmount")) ??
        Math.max(0, grossAmount - taxDeductionAmount - zakatAmount);
      const taxpayerProfileRaw = getCell(
        row,
        "taxpayerProfile"
      ).toLowerCase();
      const taxpayerProfile: "filer" | "nonFiler" =
        taxpayerProfileRaw === "nonfiler" ? "nonFiler" : "filer";
      const dividendDate = normalizeDateString(
        getCell(row, "occurredAt", "dividendDate", "dateTime", "date"),
        nowIso
      );
      const createdAt = normalizeDateString(
        getCell(row, "createdAt"),
        dividendDate
      );
      const id =
        getCell(row, "id") ||
        `dividend_import_${Date.now()}_${rowIndex}`;

      dividends.push({
        id,
        createdAt,
        symbol,
        shares: Math.round(shares),
        dividendPerShare,
        taxDeductionPct: Math.max(0, taxDeductionPct),
        taxDeductionAmount: Math.max(0, taxDeductionAmount),
        zakatAmount: Math.max(0, zakatAmount),
        grossAmount: Math.max(0, grossAmount),
        finalAmount: Math.max(0, finalAmount),
        taxpayerProfile,
        dividendDate,
      });
      continue;
    }

    if (entityValue === "bonus" || entityValue === "bonus_share") {
      const symbol = normalizeSymbol(getCell(row, "symbol", "ticker"));
      const units = parseFiniteNumber(
        getCell(row, "units", "shares", "quantity", "qty")
      );

      if (symbol.length === 0 || units === null || units <= 0) {
        continue;
      }

      const awardedAt = normalizeDateString(
        getCell(row, "occurredAt", "awardedAt", "dateTime", "date"),
        nowIso
      );
      const createdAt = normalizeDateString(
        getCell(row, "createdAt"),
        awardedAt
      );
      const id =
        getCell(row, "id") ||
        `bonus_import_${Date.now()}_${rowIndex}`;

      bonuses.push({
        id,
        createdAt,
        symbol,
        units: Math.round(units),
        awardedAt,
      });
    }
  }

  return {
    trades,
    deposits,
    dividends,
    bonuses,
  };
}

function hasAnyBackupData(data: ParsedBackupData): boolean {
  return (
    data.trades.length > 0 ||
    data.deposits.length > 0 ||
    data.dividends.length > 0 ||
    data.bonuses.length > 0
  );
}

function extractBackupRecordsFromTables(
  tables: XlsxSheetTable[]
): ParsedBackupData | null {
  // 1. Check if any sheet/table has the raw backup schema (`entity` header row)
  for (const table of tables) {
    for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
      const normalizedCells = table.rows[rowIndex]!.map(normalizeHeaderKey);
      if (
        normalizedCells.includes("entity") &&
        (normalizedCells.includes("symbol") ||
          normalizedCells.includes("occurredat") ||
          normalizedCells.includes("amount"))
      ) {
        const parsed = parseFlatRows(table.rows.slice(rowIndex));
        if (hasAnyBackupData(parsed)) {
          return parsed;
        }
      }
    }
  }

  const nowIso = new Date().toISOString();
  const combined: ParsedBackupData = {
    trades: [],
    deposits: [],
    dividends: [],
    bonuses: [],
  };
  const fallbackHoldingTrades: TradeOrderRecord[] = [];

  for (const table of tables) {
    let index = 0;
    while (index < table.rows.length) {
      const headerRow = table.rows[index]!;
      const normHeaders = headerRow.map(normalizeHeaderKey);

      const getColIdx = (...names: string[]): number => {
        for (const name of names) {
          const target = normalizeHeaderKey(name);
          const found = normHeaders.indexOf(target);
          if (found >= 0) {
            return found;
          }
        }
        return -1;
      };

      // Check for Transactions table: Type | Side | Symbol | Date Time | Quantity | Price (PKR) | Amount (PKR) | Note
      const typeCol = getColIdx("type", "transactiontype");
      const sideCol = getColIdx("side", "action");
      const symbolCol = getColIdx("symbol", "ticker", "scrip");
      const dateCol = getColIdx(
        "datetime",
        "date",
        "occurredat",
        "tradedat",
        "depositedat",
        "dividenddate",
        "awardedat"
      );
      const qtyCol = getColIdx("quantity", "units", "shares", "qty");
      const priceCol = getColIdx(
        "pricepkr",
        "price",
        "dividendpershare",
        "dps"
      );
      const amountCol = getColIdx("amountpkr", "amount", "finalamount", "netamount");
      const noteCol = getColIdx("note", "notes", "remarks");

      if (typeCol >= 0 && symbolCol >= 0 && (qtyCol >= 0 || amountCol >= 0)) {
        index += 1;
        while (index < table.rows.length) {
          const row = table.rows[index]!;
          const rowNorm = row.map(normalizeHeaderKey);
          if (rowNorm.includes("entity") && rowNorm.includes("symbol")) {
            break;
          }
          const rawType = (row[typeCol] ?? "").trim().toLowerCase();
          if (
            rawType !== "trade" &&
            rawType !== "deposit" &&
            rawType !== "dividend" &&
            rawType !== "bonus"
          ) {
            if (
              rowNorm.includes("symbol") &&
              (rowNorm.includes("units") || rowNorm.includes("company"))
            ) {
              break;
            }
            index += 1;
            continue;
          }

          const dateIso = normalizeDateString(
            dateCol >= 0 ? (row[dateCol] ?? "") : "",
            nowIso
          );
          const noteText = noteCol >= 0 ? (row[noteCol] ?? "").trim() : "";

          if (rawType === "trade") {
            const symbol = normalizeSymbol(row[symbolCol] ?? "");
            const sideText = (sideCol >= 0 ? (row[sideCol] ?? "") : "")
              .trim()
              .toLowerCase();
            const side: "buy" | "sell" =
              sideText === "sell" || sideText === "s" ? "sell" : "buy";
            const units = parseFiniteNumber(
              qtyCol >= 0 ? (row[qtyCol] ?? "") : ""
            );
            const price = parseFiniteNumber(
              priceCol >= 0 ? (row[priceCol] ?? "") : ""
            );

            if (
              symbol.length > 0 &&
              units !== null &&
              units > 0 &&
              price !== null &&
              price > 0
            ) {
              let brokerMode: "saved" | "custom" = "saved";
              let brokerName: string | null = null;
              const brokerMatch = noteText.match(/^(.*?)\s*\((saved|custom)\)$/i);
              if (brokerMatch) {
                brokerName = brokerMatch[1]?.trim() || null;
                brokerMode =
                  brokerMatch[2]?.toLowerCase() === "custom"
                    ? "custom"
                    : "saved";
              } else if (noteText.toLowerCase() === "custom") {
                brokerMode = "custom";
              } else if (
                noteText.length > 0 &&
                noteText.toLowerCase() !== "saved"
              ) {
                brokerName = noteText;
              }

              combined.trades.push({
                id: `tx_trade_${Date.now()}_${combined.trades.length + 1}`,
                createdAt: dateIso,
                tradedAt: dateIso,
                symbol,
                side,
                price,
                units: Math.round(units),
                brokerMode,
                brokerName,
                brokerFeeType: "percentage",
                brokerFeeValue: 0,
              });
            }
          } else if (rawType === "deposit") {
            const amount = parseFiniteNumber(
              amountCol >= 0 ? (row[amountCol] ?? "") : ""
            );
            if (amount !== null && amount > 0) {
              combined.deposits.push({
                id: `tx_deposit_${Date.now()}_${combined.deposits.length + 1}`,
                createdAt: dateIso,
                depositedAt: dateIso,
                amount,
                note: noteText.length > 0 ? noteText : null,
              });
            }
          } else if (rawType === "dividend") {
            const symbol = normalizeSymbol(row[symbolCol] ?? "");
            const shares = parseFiniteNumber(
              qtyCol >= 0 ? (row[qtyCol] ?? "") : ""
            );
            const dividendPerShare = parseFiniteNumber(
              priceCol >= 0 ? (row[priceCol] ?? "") : ""
            );
            const finalAmountRaw = parseFiniteNumber(
              amountCol >= 0 ? (row[amountCol] ?? "") : ""
            );

            if (
              symbol.length > 0 &&
              shares !== null &&
              shares > 0 &&
              dividendPerShare !== null &&
              dividendPerShare > 0
            ) {
              const grossAmount = shares * dividendPerShare;
              const taxMatch = noteText.match(/([0-9]+(?:\.[0-9]+)?)\s*%/);
              const taxDeductionPct = taxMatch?.[1]
                ? Number(taxMatch[1])
                : 15;
              const finalAmount =
                finalAmountRaw ??
                grossAmount * (1 - taxDeductionPct / 100);
              const taxDeductionAmount = Math.max(
                0,
                grossAmount - finalAmount
              );

              combined.dividends.push({
                id: `tx_dividend_${Date.now()}_${combined.dividends.length + 1}`,
                createdAt: dateIso,
                dividendDate: dateIso,
                symbol,
                shares: Math.round(shares),
                dividendPerShare,
                taxDeductionPct,
                taxDeductionAmount,
                zakatAmount: 0,
                grossAmount,
                finalAmount: Math.max(0, finalAmount),
                taxpayerProfile:
                  taxDeductionPct > 15 ? "nonFiler" : "filer",
              });
            }
          } else if (rawType === "bonus") {
            const symbol = normalizeSymbol(row[symbolCol] ?? "");
            const units = parseFiniteNumber(
              qtyCol >= 0 ? (row[qtyCol] ?? "") : ""
            );
            if (symbol.length > 0 && units !== null && units > 0) {
              combined.bonuses.push({
                id: `tx_bonus_${Date.now()}_${combined.bonuses.length + 1}`,
                createdAt: dateIso,
                awardedAt: dateIso,
                symbol,
                units: Math.round(units),
              });
            }
          }

          index += 1;
        }
        continue;
      }

      // Check for dedicated Trades sheet: Symbol | Side | Price | Units
      if (symbolCol >= 0 && sideCol >= 0 && priceCol >= 0 && qtyCol >= 0) {
        const subRows = [
          ["entity", ...headerRow],
          ...table.rows.slice(index + 1).map((r) => ["trade", ...r]),
        ];
        const parsedSub = parseFlatRows(subRows);
        combined.trades.push(...parsedSub.trades);
        break;
      }

      // Check for dedicated Dividends sheet: Symbol | Shares | DividendPerShare
      const dpsCol = getColIdx("dividendpershare", "dps");
      if (symbolCol >= 0 && dpsCol >= 0 && qtyCol >= 0) {
        const subRows = [
          ["entity", ...headerRow],
          ...table.rows.slice(index + 1).map((r) => ["dividend", ...r]),
        ];
        const parsedSub = parseFlatRows(subRows);
        combined.dividends.push(...parsedSub.dividends);
        break;
      }

      // Check for dedicated Deposits sheet: DepositedAt/Date | Amount | Note
      const depositedAtCol = getColIdx("depositedat");
      if (symbolCol < 0 && amountCol >= 0 && (depositedAtCol >= 0 || dateCol >= 0)) {
        const subRows = [
          ["entity", ...headerRow],
          ...table.rows.slice(index + 1).map((r) => ["deposit", ...r]),
        ];
        const parsedSub = parseFlatRows(subRows);
        combined.deposits.push(...parsedSub.deposits);
        break;
      }

      // Check for Holdings table: Symbol | Company | Sector | Units | Avg Buy Price
      const avgBuyCol = getColIdx(
        "avgbuyprice",
        "averagebuyprice",
        "avgprice",
        "averageprice",
        "buyprice"
      );
      const quoteTimeCol = getColIdx("quotetime", "asof", "date", "datetime");
      if (symbolCol >= 0 && qtyCol >= 0 && avgBuyCol >= 0) {
        index += 1;
        while (index < table.rows.length) {
          const row = table.rows[index]!;
          const rowNorm = row.map(normalizeHeaderKey);
          if (
            (rowNorm.includes("type") && rowNorm.includes("symbol")) ||
            (rowNorm.includes("entity") && rowNorm.includes("symbol"))
          ) {
            break;
          }
          const symbol = normalizeSymbol(row[symbolCol] ?? "");
          const units = parseFiniteNumber(row[qtyCol] ?? "");
          const avgPrice = parseFiniteNumber(row[avgBuyCol] ?? "");
          const tradeDate = normalizeDateString(
            quoteTimeCol >= 0 ? (row[quoteTimeCol] ?? "") : "",
            nowIso
          );

          if (
            symbol.length > 0 &&
            !symbol.includes(" ") &&
            units !== null &&
            units > 0 &&
            avgPrice !== null &&
            avgPrice > 0
          ) {
            fallbackHoldingTrades.push({
              id: `holding_trade_${Date.now()}_${fallbackHoldingTrades.length + 1}`,
              createdAt: tradeDate,
              tradedAt: tradeDate,
              symbol,
              side: "buy",
              price: avgPrice,
              units: Math.round(units),
              brokerMode: "saved",
              brokerName: null,
              brokerFeeType: "percentage",
              brokerFeeValue: 0,
            });
          }
          index += 1;
        }
        continue;
      }

      index += 1;
    }
  }

  if (combined.trades.length === 0 && fallbackHoldingTrades.length > 0) {
    combined.trades.push(...fallbackHoldingTrades);
  }

  return hasAnyBackupData(combined) ? combined : null;
}

function formatCsvCell(rawValue: string): string {
  if (rawValue.includes("\"")) {
    return `"${rawValue.replace(/"/g, "\"\"")}"`;
  }
  if (
    rawValue.includes(",") ||
    rawValue.includes("\n") ||
    rawValue.includes("\r")
  ) {
    return `"${rawValue}"`;
  }
  return rawValue;
}

export function buildCsvBackupContent(rawRows: RawRow[]): string {
  const headerLine = RAW_COLUMNS.map((column) => formatCsvCell(column)).join(",");
  const dataLines = rawRows.map((row) =>
    RAW_COLUMNS.map((column) => formatCsvCell(row[column] ?? "")).join(",")
  );
  return `${headerLine}\n${dataLines.join("\n")}`;
}

export async function exportPortfolioWorkbookBackup(): Promise<WorkbookExportSummary> {
  const snapshot = await readBackupSnapshot();
  const rawRows = buildRawRows(snapshot);
  const workbookHtml = buildWorkbookHtml(snapshot, rawRows);

  const baseDirectory = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDirectory) {
    throw new Error("Unable to access local storage directory.");
  }

  const timestampSafe = snapshot.exportedAt.replace(/[:.]/g, "-");
  const fileName = `psx-folio-portfolio-backup-${timestampSafe}.xls`;
  const fileUri = `${baseDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, workbookHtml);

  return {
    fileUri,
    fileName,
    rows: rawRows.length,
  };
}

export async function exportPortfolioBackupCsv(): Promise<WorkbookExportSummary> {
  const snapshot = await readBackupSnapshot();
  const rawRows = buildRawRows(snapshot);
  const csvContent = buildCsvBackupContent(rawRows);

  const baseDirectory = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
  if (!baseDirectory) {
    throw new Error("Unable to access local storage directory.");
  }

  const timestampSafe = snapshot.exportedAt.replace(/[:.]/g, "-");
  const fileName = `psx-folio-portfolio-backup-${timestampSafe}.csv`;
  const fileUri = `${baseDirectory}${fileName}`;
  await FileSystem.writeAsStringAsync(fileUri, csvContent);

  return {
    fileUri,
    fileName,
    rows: rawRows.length,
  };
}

async function applyParsedBackupData(
  parsed: ParsedBackupData
): Promise<WorkbookImportSummary> {
  await Promise.all([
    replaceSavedTradeOrders(parsed.trades),
    replaceSavedDepositRecords(parsed.deposits),
    replaceSavedDividendRecords(parsed.dividends),
    replaceSavedBonusShareRecords(parsed.bonuses),
  ]);

  emitPortfolioReset({
    createdAt: new Date().toISOString(),
  });

  return {
    trades: parsed.trades.length,
    deposits: parsed.deposits.length,
    dividends: parsed.dividends.length,
    bonuses: parsed.bonuses.length,
  };
}

async function importWorkbookContent(workbookContent: string): Promise<WorkbookImportSummary> {
  const parsedRows = parseRawTableFromWorkbookHtml(workbookContent);
  const parsed = parseFlatRows(parsedRows);
  return applyParsedBackupData(parsed);
}

function detectCsvDelimiter(content: string): "," | ";" {
  let inQuotes = false;
  let hasComma = false;
  let hasSemicolon = false;

  for (let index = 0; index < content.length; index += 1) {
    const ch = content[index];
    const next = content[index + 1];
    if (ch === "\"") {
      if (inQuotes && next === "\"") {
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }
    if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (hasComma || hasSemicolon) {
        break;
      }
      continue;
    }
    if (!inQuotes) {
      if (ch === ",") {
        hasComma = true;
      } else if (ch === ";") {
        hasSemicolon = true;
      }
    }
  }

  return !hasComma && hasSemicolon ? ";" : ",";
}

function parseCsvRows(rawContent: string): string[][] {
  const content = rawContent.replace(/^\uFEFF/, "");
  if (content.trim().length === 0) {
    return [];
  }

  const delimiter = detectCsvDelimiter(content);
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  for (let index = 0; index < content.length; index += 1) {
    const ch = content[index];
    const next = content[index + 1];

    if (ch === "\"") {
      if (inQuotes && next === "\"") {
        currentCell += "\"";
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (ch === delimiter && !inQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = "";
      continue;
    }

    if ((ch === "\n" || ch === "\r") && !inQuotes) {
      if (ch === "\r" && next === "\n") {
        index += 1;
      }
      currentRow.push(currentCell.trim());
      if (currentRow.some((cell) => cell.length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      currentCell = "";
      continue;
    }

    currentCell += ch;
  }

  currentRow.push(currentCell.trim());
  if (currentRow.some((cell) => cell.length > 0)) {
    rows.push(currentRow);
  }

  return rows;
}

function tryParseBackupFromCsv(content: string): ParsedBackupData | null {
  const allRows = parseCsvRows(content);
  if (allRows.length < 2) {
    return null;
  }

  const extracted = extractBackupRecordsFromTables([
    { name: "csv", rows: allRows },
  ]);
  if (extracted && hasAnyBackupData(extracted)) {
    return extracted;
  }

  const headers = allRows[0]!.map((h) => normalizeHeaderKey(h));
  const symbolIdx = headers.findIndex((h) => h === "symbol" || h === "ticker");
  const unitsIdx = headers.findIndex(
    (h) => h === "units" || h === "shares" || h === "quantity" || h === "qty"
  );
  const priceIdx = headers.findIndex(
    (h) =>
      h === "avgprice" ||
      h === "averageprice" ||
      h === "avgbuyprice" ||
      h === "averagebuyprice" ||
      h === "price" ||
      h === "buyprice"
  );

  if (symbolIdx < 0 || unitsIdx < 0 || priceIdx < 0) {
    return null;
  }

  const nowIso = new Date().toISOString();
  const trades: TradeOrderRecord[] = [];
  for (let index = 1; index < allRows.length; index += 1) {
    const cells = allRows[index]!;
    const symbol = normalizeSymbol(cells[symbolIdx] ?? "");
    const units = parseFiniteNumber(cells[unitsIdx] ?? "");
    const price = parseFiniteNumber(cells[priceIdx] ?? "");

    if (
      symbol.length > 0 &&
      units !== null &&
      units > 0 &&
      price !== null &&
      price > 0
    ) {
      trades.push({
        id: `csv_import_${Date.now()}_${index}`,
        createdAt: nowIso,
        tradedAt: nowIso,
        symbol,
        side: "buy",
        price,
        units: Math.round(units),
        brokerMode: "saved",
        brokerName: null,
        brokerFeeType: "percentage",
        brokerFeeValue: 0,
      });
    }
  }

  return trades.length > 0
    ? { trades, deposits: [], dividends: [], bonuses: [] }
    : null;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Int16Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i += 1) {
    lookup[alphabet.charCodeAt(i)] = i;
  }

  const padding = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const byteLength = Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  const bytes = new Uint8Array(byteLength);
  let writeIdx = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = lookup[clean.charCodeAt(i) ?? 0] ?? -1;
    const c1 = lookup[clean.charCodeAt(i + 1) ?? 0] ?? -1;
    const c2 = lookup[clean.charCodeAt(i + 2) ?? 0] ?? -1;
    const c3 = lookup[clean.charCodeAt(i + 3) ?? 0] ?? -1;
    if (c0 < 0 || c1 < 0) {
      break;
    }
    const triple =
      (c0 << 18) | (c1 << 12) | (Math.max(0, c2) << 6) | Math.max(0, c3);
    if (writeIdx < byteLength) {
      bytes[writeIdx++] = (triple >>> 16) & 0xff;
    }
    if (writeIdx < byteLength && c2 >= 0) {
      bytes[writeIdx++] = (triple >>> 8) & 0xff;
    }
    if (writeIdx < byteLength && c3 >= 0) {
      bytes[writeIdx++] = triple & 0xff;
    }
  }

  return bytes.subarray(0, writeIdx);
}

function formatReadError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function toUint8Array(value: unknown): Uint8Array | null {
  if (!value) {
    return null;
  }
  if (value instanceof Uint8Array) {
    return value.length > 0 ? value : null;
  }
  if (value instanceof ArrayBuffer) {
    return value.byteLength > 0 ? new Uint8Array(value) : null;
  }
  if (ArrayBuffer.isView(value)) {
    return value.byteLength > 0
      ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
      : null;
  }
  if (Array.isArray(value)) {
    return value.length > 0 ? Uint8Array.from(value) : null;
  }
  return null;
}

function readUriWithXhrArrayBuffer(fileUri: string): Promise<Uint8Array | null> {
  if (typeof XMLHttpRequest === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const xhr = new XMLHttpRequest();
      xhr.responseType = "arraybuffer";
      xhr.onload = () => {
        if (xhr.status === 0 || (xhr.status >= 200 && xhr.status < 300)) {
          resolve(toUint8Array(xhr.response));
        } else {
          resolve(null);
        }
      };
      xhr.onerror = () => resolve(null);
      xhr.onabort = () => resolve(null);
      xhr.ontimeout = () => resolve(null);
      xhr.open("GET", fileUri, true);
      xhr.send();
    } catch {
      resolve(null);
    }
  });
}

async function readUriWithFetchBytes(
  fileUri: string,
  errors: string[]
): Promise<Uint8Array | null> {
  if (typeof fetch === "function") {
    try {
      const response = await fetch(fileUri);
      if (response.ok || response.status === 0) {
        const buffer = await response.arrayBuffer();
        const bytes = toUint8Array(buffer);
        if (bytes) {
          return bytes;
        }
      }
    } catch (error) {
      errors.push(`fetch:${formatReadError(error)}`);
    }
  }

  try {
    const expoFetchModule = await import("expo/fetch");
    if (typeof expoFetchModule?.fetch === "function") {
      const response = await expoFetchModule.fetch(fileUri);
      if (response.ok || response.status === 0) {
        const buffer = await response.arrayBuffer();
        const bytes = toUint8Array(buffer);
        if (bytes) {
          return bytes;
        }
      }
    }
  } catch (error) {
    errors.push(`expoFetch:${formatReadError(error)}`);
  }

  return null;
}

export async function readBackupFilePayload(
  source: string | BackupFileSource
): Promise<{ bytes: Uint8Array | null; text: string }> {
  const fileUri = typeof source === "string" ? source : source.uri;
  const sourceBase64 = typeof source === "string" ? null : source.base64;
  const sourceFile = typeof source === "string" ? null : source.file;
  const errors: string[] = [];

  let bytes: Uint8Array | null = null;
  let text = "";

  if (typeof sourceBase64 === "string" && sourceBase64.length > 0) {
    const stripped = sourceBase64.replace(/^data:[^;]+;base64,/i, "");
    const decoded = decodeBase64ToBytes(stripped);
    if (decoded.length > 0) {
      bytes = decoded;
    }
  }

  if (!bytes && sourceFile && typeof sourceFile.arrayBuffer === "function") {
    try {
      bytes = toUint8Array(await sourceFile.arrayBuffer());
    } catch (error) {
      errors.push(`webFile.arrayBuffer:${formatReadError(error)}`);
    }
  }

  if (!bytes && fileUri.length > 0) {
    try {
      const expoFile = new ExpoFile(fileUri);
      bytes = toUint8Array(await expoFile.bytes());
    } catch (error) {
      errors.push(`expoFile.bytes:${formatReadError(error)}`);
    }
  }

  if (!bytes && fileUri.length > 0) {
    try {
      const expoFile = new ExpoFile(fileUri);
      const base64Content = await expoFile.base64();
      if (typeof base64Content === "string" && base64Content.length > 0) {
        const decoded = decodeBase64ToBytes(base64Content);
        if (decoded.length > 0) {
          bytes = decoded;
        }
      }
    } catch (error) {
      errors.push(`expoFile.base64:${formatReadError(error)}`);
    }
  }

  if (!bytes && fileUri.length > 0) {
    try {
      const base64Encoding = FileSystem.EncodingType?.Base64 ?? "base64";
      const base64Content = await FileSystem.readAsStringAsync(fileUri, {
        encoding: base64Encoding,
      });
      if (typeof base64Content === "string" && base64Content.length > 0) {
        const decoded = decodeBase64ToBytes(base64Content);
        if (decoded.length > 0) {
          bytes = decoded;
        }
      }
    } catch (error) {
      errors.push(`legacy.base64:${formatReadError(error)}`);
    }
  }

  if (!bytes && fileUri.length > 0) {
    bytes = await readUriWithFetchBytes(fileUri, errors);
  }

  if (!bytes && fileUri.length > 0) {
    bytes = await readUriWithXhrArrayBuffer(fileUri);
    if (!bytes) {
      errors.push("xhr:empty");
    }
  }

  if (bytes && bytes.length > 0 && !isZipArchiveBytes(bytes)) {
    text = decodeUtf8Bytes(bytes);
  }

  if (text.length === 0 && (!bytes || !isZipArchiveBytes(bytes))) {
    if (sourceFile && typeof sourceFile.text === "function") {
      try {
        text = await sourceFile.text();
      } catch (error) {
        errors.push(`webFile.text:${formatReadError(error)}`);
      }
    }

    if (text.length === 0 && fileUri.length > 0) {
      try {
        const expoFile = new ExpoFile(fileUri);
        text = await expoFile.text();
      } catch (error) {
        errors.push(`expoFile.text:${formatReadError(error)}`);
        try {
          const utf8Encoding = FileSystem.EncodingType?.UTF8 ?? "utf8";
          text = await FileSystem.readAsStringAsync(fileUri, {
            encoding: utf8Encoding,
          });
        } catch (legacyError) {
          errors.push(`legacy.utf8:${formatReadError(legacyError)}`);
        }
      }
    }
  }

  if ((!bytes || bytes.length === 0) && text.length === 0) {
    console.warn("Backup file read failed:", fileUri, errors);
    const firstError = errors[0] ? ` (${errors[0]})` : "";
    throw new Error(`Unable to read backup file.${firstError}`);
  }

  return { bytes, text };
}

export async function parseBackupWorkbookPayload(payload: {
  bytes: Uint8Array | null;
  text: string;
}): Promise<WorkbookImportSummary> {
  const { bytes, text: workbookContent } = payload;

  if (bytes && isZipArchiveBytes(bytes)) {
    const xlsxTables = parseXlsxArchiveTables(bytes);
    const extracted = extractBackupRecordsFromTables(xlsxTables);
    if (extracted && hasAnyBackupData(extracted)) {
      return applyParsedBackupData(extracted);
    }
    throw new Error(
      "No valid portfolio records were found in the selected XLSX file."
    );
  }

  const normalizedContent = workbookContent.toLowerCase();
  const looksLikeWorkbook =
    normalizedContent.includes("psx-backup-raw") &&
    normalizedContent.includes("<table");

  if (looksLikeWorkbook) {
    return importWorkbookContent(workbookContent);
  }

  if (
    normalizedContent.includes("<table") ||
    normalizedContent.includes("<worksheet") ||
    normalizedContent.includes("<ss:worksheet")
  ) {
    const htmlTables = parseAllTablesFromHtmlOrXml(workbookContent);
    const extracted = extractBackupRecordsFromTables(htmlTables);
    if (extracted && hasAnyBackupData(extracted)) {
      return applyParsedBackupData(extracted);
    }
  }

  const csvParsed = tryParseBackupFromCsv(workbookContent);
  if (csvParsed && hasAnyBackupData(csvParsed)) {
    return applyParsedBackupData(csvParsed);
  }

  throw new Error(
    "Unsupported backup format. Please select an XLS, XLSX, or CSV backup exported from this app."
  );
}

export async function importPortfolioWorkbookBackupFromFile(
  fileSource: string | BackupFileSource
): Promise<WorkbookImportSummary> {
  const payload = await readBackupFilePayload(fileSource);
  return parseBackupWorkbookPayload(payload);
}
