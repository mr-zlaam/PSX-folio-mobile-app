import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { crc32, deflateRawSync } from "zlib";
import {
  isZipArchiveBytes,
  parseXlsxArchiveTables,
} from "@/src/features/backup/xlsx-reader";
import type { BonusShareRecord } from "@/src/features/bonus-share/bonus-share-records";
import type { DepositRecord } from "@/src/features/deposit/deposit-records";
import type { DividendRecord } from "@/src/features/dividend/dividend-records";
import type { TradeOrderRecord } from "@/src/features/trade/trade-orders";

type MockFileBehavior = {
  bytes?: () => Promise<unknown>;
  base64?: () => Promise<string>;
  text?: () => Promise<string>;
};

let expoFileBehavior: MockFileBehavior = {};
let legacyReadBehavior: (
  uri: string,
  options?: { encoding?: string }
) => Promise<string> = async () => {
  throw new Error("legacy read blocked");
};
let expoFetchBehavior:
  | ((uri: string) => Promise<{
      ok: boolean;
      status: number;
      arrayBuffer: () => Promise<ArrayBuffer>;
    }>)
  | null = null;

const memoryTextStore = new Map<string, string>();
let sourceTrades: TradeOrderRecord[] = [];
let sourceDeposits: DepositRecord[] = [];
let sourceDividends: DividendRecord[] = [];
let sourceBonuses: BonusShareRecord[] = [];
let savedTrades: TradeOrderRecord[] = [];
let savedDeposits: DepositRecord[] = [];
let savedDividends: DividendRecord[] = [];
let savedBonuses: BonusShareRecord[] = [];
let resetEmitCount = 0;

mock.module("expo-file-system", () => ({
  File: class MockExpoFile {
    uri: string;
    constructor(uri: string) {
      this.uri = uri;
    }
    async bytes() {
      if (expoFileBehavior.bytes) {
        return expoFileBehavior.bytes();
      }
      throw new Error("expoFile.bytes unavailable");
    }
    async base64() {
      if (expoFileBehavior.base64) {
        return expoFileBehavior.base64();
      }
      throw new Error("expoFile.base64 unavailable");
    }
    async text() {
      if (expoFileBehavior.text) {
        return expoFileBehavior.text();
      }
      throw new Error("expoFile.text unavailable");
    }
  },
}));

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
    const stored = memoryTextStore.get(uri);
    if (stored !== undefined) {
      return options?.encoding === "base64"
        ? Buffer.from(stored, "utf8").toString("base64")
        : stored;
    }
    return legacyReadBehavior(uri, options);
  },
  writeAsStringAsync: async (uri: string, content: string) => {
    memoryTextStore.set(uri, content);
  },
}));

mock.module("expo/fetch", () => ({
  fetch: async (uri: string) => {
    if (!expoFetchBehavior) {
      throw new Error("expo/fetch unavailable");
    }
    return expoFetchBehavior(uri);
  },
}));

mock.module("@/src/features/trade/trade-orders", () => ({
  getSavedTradeOrders: async () => sourceTrades,
  replaceSavedTradeOrders: async (records: TradeOrderRecord[]) => {
    savedTrades = records;
  },
}));

mock.module("@/src/features/deposit/deposit-records", () => ({
  getSavedDepositRecords: async () => sourceDeposits,
  replaceSavedDepositRecords: async (records: DepositRecord[]) => {
    savedDeposits = records;
  },
}));

mock.module("@/src/features/dividend/dividend-records", () => ({
  getSavedDividendRecords: async () => sourceDividends,
  replaceSavedDividendRecords: async (records: DividendRecord[]) => {
    savedDividends = records;
  },
}));

mock.module("@/src/features/bonus-share/bonus-share-records", () => ({
  getSavedBonusShareRecords: async () => sourceBonuses,
  replaceSavedBonusShareRecords: async (records: BonusShareRecord[]) => {
    savedBonuses = records;
  },
}));

mock.module("@/src/features/portfolio/portfolio-data", () => ({
  getPortfolioHoldingsWithCachedQuotes: async () => [],
}));

mock.module("@/src/features/trade/cash-ledger", () => ({
  getCashLedgerSnapshot: async () => ({ availableCash: 0 }),
}));

mock.module("@/src/features/trade/trade-events", () => ({
  emitPortfolioReset: () => {
    resetEmitCount += 1;
  },
}));

const {
  buildCsvBackupContent,
  exportPortfolioBackupCsv,
  importPortfolioWorkbookBackupFromFile,
  parseBackupWorkbookPayload,
  readBackupFilePayload,
} = await import("./portfolio-workbook-backup");

type ZipEntrySpec = {
  name: string;
  content: string;
  useDataDescriptor?: boolean;
};

function buildMinimalZip(entries: ZipEntrySpec[]): Uint8Array {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, "utf8");
    const rawBytes = Buffer.from(entry.content, "utf8");
    const compressedBytes = deflateRawSync(rawBytes);
    const crc = crc32(rawBytes) >>> 0;
    const flags = entry.useDataDescriptor ? 0x0808 : 0x0800;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(entry.useDataDescriptor ? 0 : crc, 14);
    localHeader.writeUInt32LE(
      entry.useDataDescriptor ? 0 : compressedBytes.length,
      18
    );
    localHeader.writeUInt32LE(
      entry.useDataDescriptor ? 0 : rawBytes.length,
      22
    );
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const dataDescriptor = entry.useDataDescriptor ? Buffer.alloc(16) : null;
    if (dataDescriptor) {
      dataDescriptor.writeUInt32LE(0x08074b50, 0);
      dataDescriptor.writeUInt32LE(crc, 4);
      dataDescriptor.writeUInt32LE(compressedBytes.length, 8);
      dataDescriptor.writeUInt32LE(rawBytes.length, 12);
    }

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBytes.length, 20);
    centralHeader.writeUInt32LE(rawBytes.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localChunks.push(localHeader, nameBytes, compressedBytes);
    if (dataDescriptor) {
      localChunks.push(dataDescriptor);
    }
    centralChunks.push(centralHeader, nameBytes);

    offset +=
      localHeader.length +
      nameBytes.length +
      compressedBytes.length +
      (dataDescriptor?.length ?? 0);
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return new Uint8Array(Buffer.concat([...localChunks, centralDir, eocd]));
}

function columnIndexToLetters(colIndex: number): string {
  let n = colIndex + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildBackupXlsxFixture(options?: {
  includeRawEntityRows?: boolean;
  sheetEntryPath?: string;
  relTarget?: string;
  useDataDescriptor?: boolean;
}): Uint8Array {
  const includeRawEntityRows = options?.includeRawEntityRows ?? true;
  const sheetEntryPath = options?.sheetEntryPath ?? "xl/worksheets/sheet1.xml";
  const relTarget = options?.relTarget ?? "worksheets/sheet1.xml";

  const rows: (string | number)[][] = [
    ["PSX Portfolio Backup"],
    ["Exported At: 25-May-2026, 7:46\u202fpm"],
    ["Schema Version: 3"],
    ["Portfolio Summary"],
    [
      "Portfolio Name",
      "Total Value (PKR)",
      "Total Invested (PKR)",
      "Market Value (PKR)",
      "Free Cash (PKR)",
      "P&L (PKR)",
      "P&L %",
      "Holdings Count",
      "Last Updated",
    ],
    ["Personal", 45974.04, 207800, 254137, -208162.96, -161825.96, -77.88, 2, 46167],
    ["Holdings"],
    [
      "Symbol",
      "Company",
      "Sector",
      "Units",
      "Avg Buy Price",
      "Current Price",
      "Invested (PKR)",
      "Market Value (PKR)",
      "P&L (PKR)",
      "Return %",
      "Quote Time",
    ],
    ["LUCK", "Lucky Cement Limited", "CEMENT", 500, 350, 436.77, 175000, 218385, 43385, 24.79, 46167.65555555555],
    ["MLCF", "Maple Leaf Cement Factory Limited", "CEMENT", 400, 82, 89.38, 32800, 35752, 2952, 9.0, 46167.65555555555],
    ["Transactions"],
    ["Type", "Side", "Symbol", "Date Time", "Quantity", "Price (PKR)", "Amount (PKR)", "Note"],
    ["Trade", "BUY", "LUCK", 46167.5, 500, 350, -175000, "Default Broker (saved)"],
    ["Trade", "BUY", "MLCF", 46147.5, 400, 82, -32800, "Default Broker (saved)"],
  ];

  if (includeRawEntityRows) {
    rows.push(
      [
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
      ],
      ["meta", "", "", "", "", "", "", "", "", "", "", "", "", 3, "schemaVersion"],
      ["meta", "", "", "", "", "", "", "", "", "", "", "", "", "2026-05-25T14:46:06.032Z", "exportedAt"],
      [
        "trade",
        "trade_1779704766462_uv74yj",
        "2026-05-25T10:26:06.462Z",
        "2026-05-25T07:00:00.000Z",
        "LUCK",
        "buy",
        350,
        500,
        "saved",
        "Default Broker",
        "percentage",
        0.15,
        0.15,
        "",
        "",
      ],
      [
        "trade",
        "trade_1779704522539_63ho9n",
        "2026-05-25T10:22:02.540Z",
        "2026-05-05T07:00:00.000Z",
        "MLCF",
        "buy",
        82,
        400,
        "saved",
        "Default Broker",
        "percentage",
        0.15,
        0.15,
        "",
        "",
      ]
    );
  }

  const sharedStrings: string[] = [];
  const sharedStringIndex = new Map<string, number>();
  const internString = (text: string): number => {
    const existing = sharedStringIndex.get(text);
    if (existing !== undefined) {
      return existing;
    }
    const nextIdx = sharedStrings.length;
    sharedStrings.push(text);
    sharedStringIndex.set(text, nextIdx);
    return nextIdx;
  };

  const rowXmlParts = rows.map((row, rIdx) => {
    const rowNum = rIdx + 1;
    const cellXmlParts = row.map((cell, cIdx) => {
      if (cell === "") {
        return "";
      }
      const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
      if (typeof cell === "number") {
        return `<c r="${ref}"><v>${cell}</v></c>`;
      }
      // Mix inlineStr and sharedStrings to exercise both paths.
      if (cell === "LUCK") {
        return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(cell)}</t></is></c>`;
      }
      const sstIdx = internString(cell);
      return `<c r="${ref}" t="s"><v>${sstIdx}</v></c>`;
    });
    return `<row r="${rowNum}">${cellXmlParts.join("")}</row>`;
  });

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXmlParts.join("")}</sheetData></worksheet>`;
  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">${sharedStrings.map((s) => `<si><t>${escapeXml(s)}</t></si>`).join("")}</sst>`;
  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="psx-folio-portfolio-backup-2026" sheetId="1" r:id="rId1"/></sheets></workbook>`;
  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${relTarget}"/></Relationships>`;

  return buildMinimalZip([
    {
      name: sheetEntryPath,
      content: sheetXml,
      useDataDescriptor: options?.useDataDescriptor ?? true,
    },
    {
      name: "xl/sharedStrings.xml",
      content: sharedStringsXml,
      useDataDescriptor: options?.useDataDescriptor ?? true,
    },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: relsXml },
  ]);
}

const originalFetch = globalThis.fetch;

beforeEach(() => {
  expoFileBehavior = {};
  legacyReadBehavior = async () => {
    throw new Error("legacy read blocked");
  };
  expoFetchBehavior = null;
  memoryTextStore.clear();
  sourceTrades = [];
  sourceDeposits = [];
  sourceDividends = [];
  sourceBonuses = [];
  savedTrades = [];
  savedDeposits = [];
  savedDividends = [];
  savedBonuses = [];
  resetEmitCount = 0;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("portfolio-workbook-backup XLSX & file reading", () => {
  it("parses and imports a deflated XLSX backup matching the exported schema", async () => {
    const xlsxBytes = buildBackupXlsxFixture({
      includeRawEntityRows: true,
      useDataDescriptor: true,
    });
    expect(isZipArchiveBytes(xlsxBytes)).toBe(true);

    const tables = parseXlsxArchiveTables(xlsxBytes);
    expect(tables).toHaveLength(1);
    expect(tables[0]?.name).toBe("psx-folio-portfolio-backup-2026");

    const summary = await parseBackupWorkbookPayload({
      bytes: xlsxBytes,
      text: "",
    });
    expect(summary).toEqual({
      trades: 2,
      deposits: 0,
      dividends: 0,
      bonuses: 0,
    });
    expect(resetEmitCount).toBe(1);
    expect(savedTrades).toHaveLength(2);
    expect(savedTrades[0]).toMatchObject({
      symbol: "LUCK",
      side: "buy",
      price: 350,
      units: 500,
      brokerName: "Default Broker",
      brokerFeeValue: 0.15,
    });
    expect(savedTrades[1]).toMatchObject({
      symbol: "MLCF",
      side: "buy",
      price: 82,
      units: 400,
    });
  });

  it("falls back to the Transactions sheet table when raw entity rows are absent", async () => {
    const xlsxBytes = buildBackupXlsxFixture({
      includeRawEntityRows: false,
    });

    const summary = await parseBackupWorkbookPayload({
      bytes: xlsxBytes,
      text: "",
    });
    expect(summary.trades).toBe(2);
    expect(savedTrades.map((t) => `${t.symbol}:${t.units}@${t.price}`)).toEqual([
      "LUCK:500@350",
      "MLCF:400@82",
    ]);
  });

  it("handles backslashes, uppercase ZIP names, and ../ relationship targets", () => {
    const xlsxBytes = buildBackupXlsxFixture({
      sheetEntryPath: "XL\\WorkSheets\\Sheet1.XML",
      relTarget: "../worksheets/sheet1.xml",
    });

    const tables = parseXlsxArchiveTables(xlsxBytes);
    expect(tables).toHaveLength(1);
    expect(tables[0]?.name).toBe("psx-folio-portfolio-backup-2026");
    expect(tables[0]?.rows.length).toBe(19);
  });

  it("reads backup via ExpoFile.base64 when ExpoFile.bytes fails", async () => {
    const xlsxBytes = buildBackupXlsxFixture();
    const base64 = Buffer.from(xlsxBytes).toString("base64");

    expoFileBehavior = {
      bytes: async () => {
        throw new Error("ByteArray bridge failed");
      },
      base64: async () => base64,
    };

    const summary = await importPortfolioWorkbookBackupFromFile(
      "content://com.android.providers.downloads.documents/document/12"
    );
    expect(summary.trades).toBe(2);
  });

  it("reads backup via legacy base64 when ExpoFile methods fail", async () => {
    const xlsxBytes = buildBackupXlsxFixture();
    const base64 = Buffer.from(xlsxBytes).toString("base64");

    legacyReadBehavior = async (_uri, options) => {
      expect(options?.encoding).toBe("base64");
      return base64;
    };

    const summary = await importPortfolioWorkbookBackupFromFile(
      "file:///cache/DocumentPicker/backup.xlsx"
    );
    expect(summary.trades).toBe(2);
  });

  it("reads backup via expo/fetch when FileSystem readers reject unscoped cache URIs", async () => {
    const xlsxBytes = buildBackupXlsxFixture();

    globalThis.fetch = (async () => {
      throw new Error("global fetch does not support file://");
    }) as unknown as typeof fetch;

    expoFetchBehavior = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () =>
        xlsxBytes.buffer.slice(
          xlsxBytes.byteOffset,
          xlsxBytes.byteOffset + xlsxBytes.byteLength
        ) as ArrayBuffer,
    });

    const summary = await importPortfolioWorkbookBackupFromFile(
      "file:///data/user/0/host.exp.exponent/cache/DocumentPicker/backup.xlsx"
    );
    expect(summary.trades).toBe(2);
  });

  it("reads backup directly from pre-supplied base64 without touching native file APIs", async () => {
    const xlsxBytes = buildBackupXlsxFixture();
    const base64 = Buffer.from(xlsxBytes).toString("base64");

    const summary = await importPortfolioWorkbookBackupFromFile({
      uri: "blob:web-file",
      base64: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${base64}`,
    });
    expect(summary.trades).toBe(2);
  });

  it("throws an error prefixed with Unable to read backup file. when all readers fail", async () => {
    globalThis.fetch = (async () => {
      throw new Error("network blocked");
    }) as unknown as typeof fetch;

    await expect(
      readBackupFilePayload("content://unreadable/file.xlsx")
    ).rejects.toThrow(/^Unable to read backup file\./);
  });

  it("round-trips trades, multi-line deposits, dividends, and bonuses via buildCsvBackupContent", async () => {
    const csvText = buildCsvBackupContent([
      { entity: "meta", note: "schemaVersion", amount: "3" },
      {
        entity: "trade",
        id: "t1",
        createdAt: "2026-05-25T10:00:00.000Z",
        occurredAt: "2026-05-25T07:00:00.000Z",
        symbol: "LUCK",
        side: "buy",
        price: "350",
        units: "500",
        brokerMode: "saved",
        brokerName: "AKD Securities, Ltd.",
        brokerFeeType: "percentage",
        brokerFeeValue: "0.15",
        brokerFeePct: "0.15",
      },
      {
        entity: "trade",
        id: "t2",
        createdAt: "2026-05-26T10:00:00.000Z",
        occurredAt: "2026-05-26T07:00:00.000Z",
        symbol: "MLCF",
        side: "sell",
        price: "92",
        units: "100",
        brokerMode: "custom",
        brokerName: "Custom Desk",
        brokerFeeType: "fixed",
        brokerFeeValue: "150",
        brokerFeePct: "",
      },
      {
        entity: "deposit",
        id: "d1",
        createdAt: "2026-05-01T09:00:00.000Z",
        occurredAt: "2026-05-01T09:00:00.000Z",
        amount: "250000",
        note: "Line 1\nLine 2 \"quoted\"",
      },
      {
        entity: "dividend",
        id: "div1",
        createdAt: "2026-05-15T09:00:00.000Z",
        occurredAt: "2026-05-15T09:00:00.000Z",
        symbol: "EFERT",
        shares: "1000",
        dividendPerShare: "4.5",
        taxDeductionPct: "25",
        taxDeductionAmount: "1125",
        zakatAmount: "100",
        grossAmount: "4500",
        finalAmount: "3275",
        taxpayerProfile: "nonFiler",
      },
      {
        entity: "bonus",
        id: "b1",
        createdAt: "2026-05-20T09:00:00.000Z",
        occurredAt: "2026-05-20T09:00:00.000Z",
        symbol: "SYS",
        units: "50",
      },
    ]);

    const summary = await parseBackupWorkbookPayload({
      bytes: null,
      text: csvText,
    });

    expect(summary).toEqual({
      trades: 2,
      deposits: 1,
      dividends: 1,
      bonuses: 1,
    });
    expect(savedTrades[0]).toMatchObject({
      id: "t1",
      symbol: "LUCK",
      side: "buy",
      brokerName: "AKD Securities, Ltd.",
      brokerFeeType: "percentage",
      brokerFeeValue: 0.15,
    });
    expect(savedTrades[1]).toMatchObject({
      id: "t2",
      symbol: "MLCF",
      side: "sell",
      brokerMode: "custom",
      brokerName: "Custom Desk",
      brokerFeeType: "fixed",
      brokerFeeValue: 150,
    });
    expect(savedDeposits[0]).toMatchObject({
      id: "d1",
      amount: 250000,
      note: "Line 1\nLine 2 \"quoted\"",
    });
    expect(savedDividends[0]).toMatchObject({
      id: "div1",
      symbol: "EFERT",
      shares: 1000,
      dividendPerShare: 4.5,
      taxDeductionPct: 25,
      taxDeductionAmount: 1125,
      zakatAmount: 100,
      grossAmount: 4500,
      finalAmount: 3275,
      taxpayerProfile: "nonFiler",
    });
    expect(savedBonuses[0]).toMatchObject({
      id: "b1",
      symbol: "SYS",
      units: 50,
    });
  });

  it("exports CSV backup and re-imports it through importPortfolioWorkbookBackupFromFile", async () => {
    sourceTrades = [
      {
        id: "exp_t1",
        createdAt: "2026-05-25T10:26:06.462Z",
        tradedAt: "2026-05-25T07:00:00.000Z",
        symbol: "LUCK",
        side: "buy",
        price: 350,
        units: 500,
        brokerMode: "saved",
        brokerName: "Default Broker",
        brokerFeeType: "percentage",
        brokerFeeValue: 0.15,
      },
    ];
    sourceDeposits = [
      {
        id: "exp_d1",
        createdAt: "2026-05-01T08:00:00.000Z",
        depositedAt: "2026-05-01T08:00:00.000Z",
        amount: 200000,
        note: "Initial capital",
      },
    ];

    const exported = await exportPortfolioBackupCsv();
    expect(exported.fileName).toMatch(/^psx-folio-portfolio-backup-.*\.csv$/);
    expect(exported.rows).toBe(4); // 2 meta rows + 1 trade + 1 deposit
    expect(memoryTextStore.has(exported.fileUri)).toBe(true);

    const summary = await importPortfolioWorkbookBackupFromFile(exported.fileUri);
    expect(summary).toEqual({
      trades: 1,
      deposits: 1,
      dividends: 0,
      bonuses: 0,
    });
    expect(savedTrades[0]?.symbol).toBe("LUCK");
    expect(savedDeposits[0]?.amount).toBe(200000);
  });

  it("imports Excel UTF-8 BOM semicolon-delimited CSV and legacy Holdings CSV", async () => {
    const bomSemicolonCsv = [
      "\uFEFFentity;symbol;side;price;units;occurredAt;amount",
      "trade;LUCK;buy;350;500;2026-05-25T07:00:00.000Z;",
      "deposit;;;;;;25000",
    ].join("\r\n");

    const bomSummary = await parseBackupWorkbookPayload({
      bytes: null,
      text: bomSemicolonCsv,
    });
    expect(bomSummary).toEqual({
      trades: 1,
      deposits: 1,
      dividends: 0,
      bonuses: 0,
    });

    const holdingsCsv = [
      "Symbol,Company,Sector,Units,Avg Price,Invested,Current Price,Market Value,P&L,P&L %",
      'LUCK,"Lucky Cement Limited",CEMENT,500,350.00,175000.00,436.77,218385.00,43385.00,24.79%',
      'MLCF,"Maple Leaf Cement",CEMENT,400,82.00,32800.00,89.38,35752.00,2952.00,9.00%',
    ].join("\n");

    const holdingsSummary = await parseBackupWorkbookPayload({
      bytes: null,
      text: holdingsCsv,
    });
    expect(holdingsSummary).toEqual({
      trades: 2,
      deposits: 0,
      dividends: 0,
      bonuses: 0,
    });
    expect(savedTrades.map((t) => `${t.symbol}:${t.units}@${t.price}`)).toEqual([
      "LUCK:500@350",
      "MLCF:400@82",
    ]);
  });
});
