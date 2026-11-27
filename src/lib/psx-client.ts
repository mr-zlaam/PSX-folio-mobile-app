const PSX_BASE_URL = "https://dps.psx.com.pk";
const PSX_HOME_URL = `${PSX_BASE_URL}/`;
const PSX_SECTOR_SUMMARY_URL = `${PSX_BASE_URL}/sector-summary`;
const PSX_MARKET_WATCH_URL = `${PSX_BASE_URL}/market-watch`;
const PSX_SYMBOLS_URL = `${PSX_BASE_URL}/symbols`;
const PSX_INTRADAY_BASE_URL = `${PSX_BASE_URL}/timeseries/int`;
const PSX_EOD_BASE_URL = `${PSX_BASE_URL}/timeseries/eod`;
const PSX_INDICES_BASE_URL = `${PSX_BASE_URL}/indices`;
const PSX_COMPANY_BASE_URL = `${PSX_BASE_URL}/company`;

export const PSX_BROWSER_HEADERS: Readonly<Record<string, string>> = {
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
  "Accept-Language": "en-US,en;q=0.9",
  Referer: "https://dps.psx.com.pk/",
};

const DEFAULT_TIMEOUT_MS = 15_000;
const PSX_JSON_TIMEOUT_MS = 15_000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const PSX_SESSION_STORAGE_KEY = "psx-req-id-session-v1";
const CONSTITUENT_CACHE_TTL_MS = 60 * 1000;
const JSON_API_CIRCUIT_BREAKER_MS = 60 * 1000;
const RECENT_JSON_CACHE_TTL_MS = 20 * 1000;

export type PsxRawIntradayRow = [number, number, number];
export type PsxRawEodRow = [number, number, number, number];

export type PsxFallbackSymbolItem = {
  symbol: string;
  name: string;
  sectorName: string;
  isETF: boolean;
  isDebt: boolean;
};

export type ParsedConstituentQuoteItem = {
  symbol: string;
  name: string;
  sectorName: string;
  ldcp: number;
  open: number;
  high: number;
  low: number;
  current: number;
  change: number;
  changePct: number;
  volume: number;
  asOfEpochSec: number;
};

const PSX_SECTOR_CODE_MAP: Record<string, string> = {
  "0801": "CLOSE-END MUTUAL FUND",
  "0802": "MODARABAS",
  "0803": "LEASING COMPANIES",
  "0804": "INV. BANKS / INV. COS. / SECURITIES COS.",
  "0805": "COMMERCIAL BANKS",
  "0806": "INSURANCE",
  "0807": "TEXTILE SPINNING",
  "0808": "TEXTILE WEAVING",
  "0809": "TEXTILE COMPOSITE",
  "0810": "WOOLLEN",
  "0811": "SYNTHETIC & RAYON",
  "0812": "JUTE",
  "0813": "SUGAR & ALLIED INDUSTRIES",
  "0814": "CEMENT",
  "0815": "TOBACCO",
  "0816": "REFINERY",
  "0817": "POWER GENERATION & DISTRIBUTION",
  "0818": "OIL & GAS MARKETING COMPANIES",
  "0819": "OIL & GAS EXPLORATION COMPANIES",
  "0820": "ENGINEERING",
  "0821": "AUTOMOBILE ASSEMBLER",
  "0822": "AUTOMOBILE PARTS & ACCESSORIES",
  "0823": "CABLE & ELECTRICAL GOODS",
  "0824": "TRANSPORT",
  "0825": "TECHNOLOGY & COMMUNICATION",
  "0826": "FERTILIZER",
  "0827": "PHARMACEUTICALS",
  "0828": "CHEMICAL",
  "0829": "PAPER, BOARD & PACKAGING",
  "0830": "VANASPATI & ALLIED INDUSTRIES",
  "0831": "LEATHER & TANNERIES",
  "0832": "FOOD & PERSONAL CARE PRODUCTS",
  "0833": "GLASS & CERAMICS",
  "0834": "MISCELLANEOUS",
  "0835": "BONDS",
  "0836": "EXCHANGE TRADED FUNDS",
  "0837": "REAL ESTATE INVESTMENT TRUST",
  "0838": "PROPERTY",
};

let cachedReqId: string | null = null;
let cachedSessionAt = 0;
let hasHydratedPersistedSession = false;
let inFlightSessionPromise: Promise<string | null> | null = null;
const jsonEndpointUnavailableUntilByKey = new Map<string, number>();
const inFlightJsonRequests = new Map<string, Promise<unknown>>();
const recentJsonResponses = new Map<string, { at: number; data: unknown }>();

async function readPersistedReqId(): Promise<{
  reqId: string;
  sessionAt: number;
} | null> {
  try {
    const mod = await import("@react-native-async-storage/async-storage");
    const storage = mod.default;
    if (!storage || typeof storage.getItem !== "function") {
      return null;
    }
    const raw = await storage.getItem(PSX_SESSION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<{
      reqId: unknown;
      sessionAt: unknown;
    }>;
    if (
      typeof parsed.reqId === "string" &&
      parsed.reqId.trim().length > 0 &&
      typeof parsed.sessionAt === "number" &&
      Number.isFinite(parsed.sessionAt)
    ) {
      return {
        reqId: parsed.reqId.trim(),
        sessionAt: parsed.sessionAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

async function persistReqId(reqId: string, sessionAt: number): Promise<void> {
  try {
    const mod = await import("@react-native-async-storage/async-storage");
    const storage = mod.default;
    if (!storage || typeof storage.setItem !== "function") {
      return;
    }
    await storage.setItem(
      PSX_SESSION_STORAGE_KEY,
      JSON.stringify({ reqId, sessionAt })
    );
  } catch {
    // Ignore persistence failures (e.g. non-RN test environments).
  }
}

export function resetPsxClientStateForTests(): void {
  cachedReqId = null;
  cachedSessionAt = 0;
  hasHydratedPersistedSession = false;
  inFlightSessionPromise = null;
  jsonEndpointUnavailableUntilByKey.clear();
  inFlightJsonRequests.clear();
  recentJsonResponses.clear();
  cachedConstituentQuotes.clear();
  cachedConstituentsAt = 0;
  inFlightConstituentsPromise = null;
}

function getEndpointCircuitKey(url: string): string {
  if (url.includes("/symbols")) {
    return "symbols";
  }
  return url;
}

const cachedConstituentQuotes = new Map<string, ParsedConstituentQuoteItem>();
let cachedConstituentsAt = 0;
let inFlightConstituentsPromise: Promise<Map<string, ParsedConstituentQuoteItem>> | null =
  null;

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, " ");
}

function stripHtmlTags(value: string): string {
  return value.replace(/<[^>]*>/g, " ");
}

function normalizeText(value: string): string {
  return decodeHtmlEntities(stripHtmlTags(value)).replace(/\s+/g, " ").trim();
}

function parseNumberText(value: string): number {
  const cleaned = normalizeText(value)
    .replace(/Rs\.?/gi, "")
    .replace(/,/g, "")
    .replace(/%/g, "")
    .replace(/[()]/g, "")
    .trim();
  if (cleaned.length === 0) {
    return 0;
  }

  const parsed = Number.parseFloat(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseNumberFromCell(cellHtml: string): number {
  const dataOrderMatch = cellHtml.match(/data-order\s*=\s*["']([^"']+)["']/i);
  if (dataOrderMatch?.[1]) {
    const parsed = Number.parseFloat(dataOrderMatch[1].replace(/,/g, "").trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return parseNumberText(cellHtml);
}

function parseSymbolFromCell(cellHtml: string): string {
  const dataSearchMatch = cellHtml.match(/data-search\s*=\s*["']([^"']+)["']/i);
  if (dataSearchMatch?.[1]) {
    return dataSearchMatch[1].trim().toUpperCase();
  }

  const dataOrderMatch = cellHtml.match(/data-order\s*=\s*["']([^"']+)["']/i);
  if (dataOrderMatch?.[1]) {
    return dataOrderMatch[1].trim().toUpperCase();
  }

  const text = normalizeText(cellHtml);
  if (text.length === 0) {
    return "";
  }

  return (text.split(" ")[0] ?? "").trim().toUpperCase();
}

function parseCompanyNameFromSymbolCell(cellHtml: string): string | null {
  const tippyMatch =
    cellHtml.match(/data-tippy\s*=\s*["']([^"']+)["']/i) ??
    cellHtml.match(/data-title\s*=\s*["']([^"']+)["']/i) ??
    cellHtml.match(/title\s*=\s*["']([^"']+)["']/i);
  if (tippyMatch?.[1]) {
    const cleaned = normalizeText(tippyMatch[1]);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }

  return null;
}

function resolveSectorName(
  rawSector: string,
  dynamicSectorMap?: Map<string, string>
): string {
  const cleaned = normalizeText(rawSector).toUpperCase();
  if (cleaned.length === 0) {
    return "EQUITY";
  }

  const fromDynamic = dynamicSectorMap?.get(cleaned);
  if (fromDynamic && fromDynamic.length > 0) {
    return fromDynamic;
  }

  const fromStatic = PSX_SECTOR_CODE_MAP[cleaned];
  if (fromStatic) {
    return fromStatic;
  }

  return cleaned;
}

export async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export function ingestPsxHtml(html: string): string | null {
  if (!html || html.length === 0) {
    return cachedReqId;
  }

  const tokenMatch =
    html.match(/window\.__ps\s*=\s*\{[^}]*"_k"\s*:\s*"([^"]+)"/) ??
    html.match(/"_k"\s*:\s*"([^"]+)"/);
  if (tokenMatch?.[1]) {
    const nextToken = tokenMatch[1].trim();
    const now = Date.now();
    const tokenChanged = nextToken !== cachedReqId;
    cachedReqId = nextToken;
    cachedSessionAt = now;
    hasHydratedPersistedSession = true;
    if (tokenChanged && nextToken.length > 0) {
      void persistReqId(nextToken, now);
    }
  }

  return cachedReqId;
}

async function fetchSessionTokenFromPage(url: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(url, {
      headers: {
        ...PSX_BROWSER_HEADERS,
        Accept: "text/html",
      },
    });
    if (!response.ok) {
      return null;
    }

    const html = await response.text();
    const previousToken = cachedReqId;
    const token = ingestPsxHtml(html);
    return token && (token !== previousToken || cachedSessionAt > 0)
      ? token
      : null;
  } catch {
    return null;
  }
}

async function ensurePsxSession(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedReqId &&
    now - cachedSessionAt < SESSION_TTL_MS
  ) {
    return cachedReqId;
  }

  if (!forceRefresh && !hasHydratedPersistedSession) {
    hasHydratedPersistedSession = true;
    const persisted = await readPersistedReqId();
    if (
      persisted &&
      Date.now() - persisted.sessionAt < SESSION_TTL_MS &&
      !cachedReqId
    ) {
      cachedReqId = persisted.reqId;
      cachedSessionAt = persisted.sessionAt;
      return cachedReqId;
    }
  }

  if (inFlightSessionPromise) {
    return inFlightSessionPromise;
  }

  inFlightSessionPromise = (async () => {
    try {
      const fromSectorSummary = await fetchSessionTokenFromPage(
        PSX_SECTOR_SUMMARY_URL
      );
      if (fromSectorSummary) {
        return fromSectorSummary;
      }

      const fromHome = await fetchSessionTokenFromPage(PSX_HOME_URL);
      return fromHome ?? cachedReqId;
    } finally {
      inFlightSessionPromise = null;
    }
  })();

  return inFlightSessionPromise;
}

export async function warmPsxSession(): Promise<string | null> {
  return ensurePsxSession(false);
}

export async function psxFetchJson<T>(
  url: string,
  timeoutMs = PSX_JSON_TIMEOUT_MS
): Promise<T> {
  const recentEntry = recentJsonResponses.get(url);
  if (recentEntry && Date.now() - recentEntry.at < RECENT_JSON_CACHE_TTL_MS) {
    return recentEntry.data as T;
  }

  const circuitKey = getEndpointCircuitKey(url);
  const unavailableUntil = jsonEndpointUnavailableUntilByKey.get(circuitKey) ?? 0;
  if (Date.now() < unavailableUntil) {
    throw new Error(`PSX JSON endpoint circuit-broken: ${url}`);
  }

  const existingInFlight = inFlightJsonRequests.get(url);
  if (existingInFlight) {
    return existingInFlight as Promise<T>;
  }

  const attemptJsonFetch = async (
    reqId: string
  ): Promise<{ ok: true; data: T } | { ok: false }> => {
    const headers: Record<string, string> = {
      ...PSX_BROWSER_HEADERS,
      Accept: "application/json, text/javascript, */*; q=0.01",
      "X-Requested-With": "XMLHttpRequest",
      "X-Req-Id": reqId,
    };

    const response = await fetchWithTimeout(
      url,
      {
        headers,
      },
      timeoutMs
    );

    const text = await response.text();
    const trimmed = text.trim();
    if (response.ok && (trimmed.startsWith("{") || trimmed.startsWith("["))) {
      return {
        ok: true,
        data: JSON.parse(trimmed) as T,
      };
    }

    ingestPsxHtml(trimmed);
    return { ok: false };
  };

  const requestPromise = (async (): Promise<T> => {
    let reqId = await ensurePsxSession(false);
    if (!reqId) {
      reqId = await ensurePsxSession(true);
    }
    if (!reqId) {
      throw new Error(`PSX session token unavailable: ${url}`);
    }

    const firstAttempt = await attemptJsonFetch(reqId);
    if (firstAttempt.ok) {
      jsonEndpointUnavailableUntilByKey.delete(circuitKey);
      recentJsonResponses.set(url, { at: Date.now(), data: firstAttempt.data });
      return firstAttempt.data;
    }

    const refreshedReqId =
      cachedReqId && cachedReqId !== reqId
        ? cachedReqId
        : await ensurePsxSession(true);

    if (refreshedReqId) {
      const retryAttempt = await attemptJsonFetch(refreshedReqId);
      if (retryAttempt.ok) {
        jsonEndpointUnavailableUntilByKey.delete(circuitKey);
        recentJsonResponses.set(url, { at: Date.now(), data: retryAttempt.data });
        return retryAttempt.data;
      }
    }

    jsonEndpointUnavailableUntilByKey.set(
      circuitKey,
      Date.now() + JSON_API_CIRCUIT_BREAKER_MS
    );
    throw new Error(`PSX JSON endpoint unavailable: ${url}`);
  })();

  inFlightJsonRequests.set(url, requestPromise);
  try {
    return await requestPromise;
  } finally {
    inFlightJsonRequests.delete(url);
  }
}

function buildPsxAbsoluteUrl(urlOrPath: string): string {
  const normalized = urlOrPath.trim();
  if (/^https?:\/\//i.test(normalized)) {
    return normalized;
  }
  const normalizedPath = normalized.startsWith("/") ? normalized : `/${normalized}`;
  return `${PSX_BASE_URL}${normalizedPath}`;
}

export async function psxFetchHtml(
  urlOrPath: string,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<string> {
  const response = await fetchWithTimeout(
    buildPsxAbsoluteUrl(urlOrPath),
    {
      headers: {
        ...PSX_BROWSER_HEADERS,
        Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      },
    },
    timeoutMs
  );

  const html = await response.text();
  ingestPsxHtml(html);

  if (!response.ok) {
    throw new Error(`PSX HTML request failed (${response.status}): ${urlOrPath}`);
  }

  return html;
}

export async function psxPostForm(
  path: string,
  payload: Record<string, string>,
  options?: { accept?: string; timeoutMs?: number }
): Promise<string> {
  const targetUrl = buildPsxAbsoluteUrl(path);
  const acceptHeader = options?.accept ?? "text/html, */*; q=0.01";
  const timeoutMs = options?.timeoutMs ?? PSX_JSON_TIMEOUT_MS;
  const encodedBody = new URLSearchParams(payload).toString();

  const attemptPost = async (
    reqId: string
  ): Promise<{ ok: true; text: string } | { ok: false; status: number }> => {
    const response = await fetchWithTimeout(
      targetUrl,
      {
        method: "POST",
        headers: {
          ...PSX_BROWSER_HEADERS,
          Accept: acceptHeader,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Origin: PSX_BASE_URL,
          "X-Requested-With": "XMLHttpRequest",
          "X-Req-Id": reqId,
        },
        body: encodedBody,
      },
      timeoutMs
    );

    const responseText = await response.text();
    if (response.ok) {
      return { ok: true, text: responseText };
    }

    ingestPsxHtml(responseText);
    return { ok: false, status: response.status };
  };

  let reqId = await ensurePsxSession(false);
  if (!reqId) {
    reqId = await ensurePsxSession(true);
  }
  if (!reqId) {
    throw new Error(`PSX session token unavailable: ${path}`);
  }

  const firstAttempt = await attemptPost(reqId);
  if (firstAttempt.ok) {
    return firstAttempt.text;
  }

  const refreshedReqId =
    cachedReqId && cachedReqId !== reqId
      ? cachedReqId
      : await ensurePsxSession(true);

  if (refreshedReqId) {
    const retryAttempt = await attemptPost(refreshedReqId);
    if (retryAttempt.ok) {
      return retryAttempt.text;
    }
    throw new Error(`PSX POST ${path} failed (${retryAttempt.status})`);
  }

  throw new Error(`PSX POST ${path} failed (${firstAttempt.status})`);
}

function upsertConstituentQuote(item: ParsedConstituentQuoteItem): void {
  const existing = cachedConstituentQuotes.get(item.symbol);
  if (!existing) {
    cachedConstituentQuotes.set(item.symbol, item);
    return;
  }

  const resolvedName =
    item.name && item.name !== item.symbol
      ? item.name
      : existing.name && existing.name !== existing.symbol
        ? existing.name
        : item.symbol;

  const resolvedSector =
    item.sectorName && item.sectorName !== "EQUITY" && item.sectorName !== "UNKNOWN"
      ? item.sectorName
      : existing.sectorName && existing.sectorName !== "EQUITY"
        ? existing.sectorName
        : item.sectorName || "EQUITY";

  cachedConstituentQuotes.set(item.symbol, {
    symbol: item.symbol,
    name: resolvedName,
    sectorName: resolvedSector,
    ldcp: item.ldcp > 0 ? item.ldcp : existing.ldcp,
    open: item.open > 0 ? item.open : existing.open,
    high: item.high > 0 ? item.high : existing.high,
    low: item.low > 0 ? item.low : existing.low,
    current: item.current > 0 ? item.current : existing.current,
    change: item.current > 0 ? item.change : existing.change,
    changePct: item.current > 0 ? item.changePct : existing.changePct,
    volume: item.volume > 0 ? item.volume : existing.volume,
    asOfEpochSec: Math.max(item.asOfEpochSec, existing.asOfEpochSec),
  });
}

function parseSectorMapFromHtml(html: string): Map<string, string> {
  const sectorMap = new Map<string, string>();
  const optionRegex = /<option\b[^>]*value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi;
  let match: RegExpExecArray | null = null;
  while (true) {
    match = optionRegex.exec(html);
    if (!match) {
      break;
    }
    const code = normalizeText(match[1] ?? "").toUpperCase();
    const label = normalizeText(match[2] ?? "").toUpperCase();
    if (code.length === 4 && /^\d{4}$/.test(code) && label.length > 0) {
      sectorMap.set(code, label);
    }
  }
  return sectorMap;
}

function parseMarketWatchFromHtml(html: string): ParsedConstituentQuoteItem[] {
  ingestPsxHtml(html);
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!tbodyMatch?.[1]) {
    return [];
  }

  const dynamicSectorMap = parseSectorMapFromHtml(html);
  const nowEpochSec = Math.floor(Date.now() / 1000);
  const rowMatches = tbodyMatch[1].match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  const items: ParsedConstituentQuoteItem[] = [];

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<td\b[\s\S]*?<\/td>/gi) ?? [];
    if (cellMatches.length < 11) {
      continue;
    }

    const symbol = parseSymbolFromCell(cellMatches[0] ?? "");
    if (symbol.length === 0) {
      continue;
    }

    const nameFromAttr = parseCompanyNameFromSymbolCell(cellMatches[0] ?? "");
    const rawSector = normalizeText(cellMatches[1] ?? "");
    const sectorName = resolveSectorName(rawSector, dynamicSectorMap);
    const ldcp = parseNumberFromCell(cellMatches[3] ?? "");
    const open = parseNumberFromCell(cellMatches[4] ?? "");
    const high = parseNumberFromCell(cellMatches[5] ?? "");
    const low = parseNumberFromCell(cellMatches[6] ?? "");
    const current = parseNumberFromCell(cellMatches[7] ?? "");
    const change = parseNumberFromCell(cellMatches[8] ?? "");
    const changePct = parseNumberFromCell(cellMatches[9] ?? "");
    const volume = parseNumberFromCell(cellMatches[10] ?? "");

    const resolvedCurrent = current > 0 ? current : ldcp;
    const resolvedLdcp = ldcp > 0 ? ldcp : resolvedCurrent - change;

    items.push({
      symbol,
      name: nameFromAttr ?? symbol,
      sectorName,
      ldcp: resolvedLdcp > 0 ? resolvedLdcp : resolvedCurrent,
      open: open > 0 ? open : resolvedLdcp,
      high: high > 0 ? Math.max(high, resolvedCurrent) : resolvedCurrent,
      low: low > 0 ? Math.min(low, resolvedCurrent) : resolvedCurrent,
      current: resolvedCurrent,
      change,
      changePct,
      volume: Math.max(0, volume),
      asOfEpochSec: nowEpochSec,
    });
  }

  return items;
}

export function parseConstituentsFromHtml(html: string): ParsedConstituentQuoteItem[] {
  ingestPsxHtml(html);
  const tbodyMatch = html.match(/<tbody[^>]*>([\s\S]*?)<\/tbody>/i);
  if (!tbodyMatch?.[1]) {
    return [];
  }

  const nowEpochSec = Math.floor(Date.now() / 1000);
  const rowMatches = tbodyMatch[1].match(/<tr\b[\s\S]*?<\/tr>/gi) ?? [];
  const items: ParsedConstituentQuoteItem[] = [];

  for (const rowHtml of rowMatches) {
    const cellMatches = rowHtml.match(/<td\b[\s\S]*?<\/td>/gi) ?? [];
    if (cellMatches.length < 9) {
      continue;
    }

    const symbol = parseSymbolFromCell(cellMatches[0] ?? "");
    if (symbol.length === 0) {
      continue;
    }

    const name = normalizeText(cellMatches[1] ?? "") || symbol;
    const ldcp = parseNumberFromCell(cellMatches[2] ?? "");
    const current = parseNumberFromCell(cellMatches[3] ?? "");
    const change = parseNumberFromCell(cellMatches[4] ?? "");
    const changePct = parseNumberFromCell(cellMatches[5] ?? "");
    const volume = parseNumberFromCell(cellMatches[8] ?? "");

    const resolvedCurrent = current > 0 ? current : ldcp;
    const resolvedLdcp = ldcp > 0 ? ldcp : resolvedCurrent - change;
    const resolvedHigh = Math.max(resolvedCurrent, resolvedLdcp);
    const resolvedLow = Math.min(
      resolvedCurrent > 0 ? resolvedCurrent : resolvedLdcp,
      resolvedLdcp > 0 ? resolvedLdcp : resolvedCurrent
    );

    const item: ParsedConstituentQuoteItem = {
      symbol,
      name,
      sectorName: "EQUITY",
      ldcp: resolvedLdcp,
      open: resolvedLdcp,
      high: resolvedHigh,
      low: resolvedLow,
      current: resolvedCurrent,
      change,
      changePct,
      volume: Math.max(0, volume),
      asOfEpochSec: nowEpochSec,
    };
    items.push(item);
    upsertConstituentQuote(item);
  }

  return items;
}

async function ensureConstituentQuotesLoaded(
  forceRefresh = false
): Promise<Map<string, ParsedConstituentQuoteItem>> {
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedConstituentQuotes.size >= 100 &&
    now - cachedConstituentsAt < CONSTITUENT_CACHE_TTL_MS
  ) {
    return cachedConstituentQuotes;
  }

  if (inFlightConstituentsPromise) {
    return inFlightConstituentsPromise;
  }

  inFlightConstituentsPromise = (async () => {
    const fetchMarketWatchTask = (async () => {
      try {
        const response = await fetchWithTimeout(PSX_MARKET_WATCH_URL, {
          headers: {
            ...PSX_BROWSER_HEADERS,
            Accept: "text/html",
          },
        });
        if (!response.ok) {
          return;
        }
        const html = await response.text();
        const items = parseMarketWatchFromHtml(html);
        for (const item of items) {
          upsertConstituentQuote(item);
        }
      } catch {
        // Ignore market-watch error if indices succeed.
      }
    })();

    const indexCodes = ["KSE100", "KMIALLSHR", "KSE30", "MII30"];
    const fetchIndicesTasks = indexCodes.map(async (code) => {
      try {
        const response = await fetchWithTimeout(
          `${PSX_INDICES_BASE_URL}/${encodeURIComponent(code)}`,
          {
            headers: {
              ...PSX_BROWSER_HEADERS,
              Accept: "text/html",
            },
          }
        );
        if (!response.ok) {
          return;
        }
        const html = await response.text();
        parseConstituentsFromHtml(html);
      } catch {
        // Ignore individual index failure.
      }
    });

    await Promise.allSettled([fetchMarketWatchTask, ...fetchIndicesTasks]);

    if (cachedConstituentQuotes.size > 0) {
      cachedConstituentsAt = Date.now();
    }

    return cachedConstituentQuotes;
  })();

  try {
    return await inFlightConstituentsPromise;
  } finally {
    inFlightConstituentsPromise = null;
  }
}

export async function fetchPsxSymbolsPayload(): Promise<unknown[]> {
  try {
    const payload = await psxFetchJson<unknown>(PSX_SYMBOLS_URL);
    if (Array.isArray(payload) && payload.length > 0) {
      return payload;
    }
  } catch {
    // Fall back to HTML scraping below.
  }

  const constituentMap = await ensureConstituentQuotesLoaded(false);
  if (constituentMap.size === 0) {
    await ensureConstituentQuotesLoaded(true);
  }

  if (cachedConstituentQuotes.size === 0) {
    throw new Error("Unable to load PSX symbols from JSON or HTML fallback");
  }

  const fallbackSymbols: PsxFallbackSymbolItem[] = [];
  for (const item of cachedConstituentQuotes.values()) {
    fallbackSymbols.push({
      symbol: item.symbol,
      name: item.name,
      sectorName: item.sectorName || "EQUITY",
      isETF:
        item.symbol.endsWith("ETF") ||
        item.sectorName === "EXCHANGE TRADED FUNDS",
      isDebt: item.sectorName === "BONDS",
    });
  }

  return fallbackSymbols;
}

async function fetchCompanyQuoteFromHtml(symbol: string): Promise<{
  lastPrice: number;
  previousClose: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  asOfEpochSec: number;
} | null> {
  const normalizedSymbol = symbol.trim().toUpperCase();
  if (normalizedSymbol.length === 0) {
    return null;
  }

  try {
    const response = await fetchWithTimeout(
      `${PSX_COMPANY_BASE_URL}/${encodeURIComponent(normalizedSymbol)}`,
      {
        headers: {
          ...PSX_BROWSER_HEADERS,
          Accept: "text/html",
        },
      }
    );
    if (!response.ok) {
      return null;
    }

    const html = await response.text();
    ingestPsxHtml(html);

    const closeMatch = html.match(
      /<div class="quote__close"[^>]*>([\s\S]*?)<\/div>/i
    );
    let lastPrice = closeMatch?.[1] ? parseNumberText(closeMatch[1]) : 0;

    const quoteNameMatch = html.match(
      /class="quote__name"[^>]*>([\s\S]*?)<div class="quote__sector">/i
    );
    const companyName = quoteNameMatch?.[1]
      ? normalizeText(quoteNameMatch[1])
      : normalizedSymbol;

    const sectorMatch = html.match(
      /class="quote__sector"[^>]*>\s*<span>([\s\S]*?)<\/span>/i
    );
    const sectorName = sectorMatch?.[1]
      ? normalizeText(sectorMatch[1]).toUpperCase()
      : "EQUITY";

    const statsMap = new Map<string, string>();
    const statsRegex =
      /<div class="stats_label">([\s\S]*?)<\/div>\s*<div class="stats_value">([\s\S]*?)<\/div>/gi;
    let statMatch: RegExpExecArray | null = null;
    while (true) {
      statMatch = statsRegex.exec(html);
      if (!statMatch) {
        break;
      }
      const label = normalizeText(statMatch[1] ?? "").toUpperCase();
      const val = normalizeText(statMatch[2] ?? "");
      if (label.length > 0 && val.length > 0 && !statsMap.has(label)) {
        statsMap.set(label, val);
      }
    }

    const ldcp = parseNumberText(statsMap.get("LDCP") ?? "");
    const openPrice = parseNumberText(statsMap.get("OPEN") ?? "");
    let highPrice = parseNumberText(statsMap.get("HIGH") ?? "");
    let lowPrice = parseNumberText(statsMap.get("LOW") ?? "");
    const volume = parseNumberText(statsMap.get("VOLUME") ?? "");

    if ((highPrice <= 0 || lowPrice <= 0) && statsMap.has("DAY'S RANGE")) {
      const rangeParts = (statsMap.get("DAY'S RANGE") ?? "").split(/[—–-]/);
      if (rangeParts.length >= 2) {
        const parsedLow = parseNumberText(rangeParts[0] ?? "");
        const parsedHigh = parseNumberText(rangeParts[1] ?? "");
        if (parsedLow > 0) {
          lowPrice = parsedLow;
        }
        if (parsedHigh > 0) {
          highPrice = parsedHigh;
        }
      }
    }

    if (lastPrice <= 0 && ldcp > 0) {
      lastPrice = ldcp;
    }
    if (lastPrice <= 0) {
      return null;
    }

    const resolvedPrevClose = ldcp > 0 ? ldcp : lastPrice;
    const resolvedHigh = highPrice > 0 ? Math.max(highPrice, lastPrice) : lastPrice;
    const resolvedLow = lowPrice > 0 ? Math.min(lowPrice, lastPrice) : lastPrice;
    const resolvedOpen = openPrice > 0 ? openPrice : resolvedPrevClose;
    const nowEpochSec = Math.floor(Date.now() / 1000);
    const change = lastPrice - resolvedPrevClose;
    const changePct =
      resolvedPrevClose > 0 ? (change / resolvedPrevClose) * 100 : 0;

    upsertConstituentQuote({
      symbol: normalizedSymbol,
      name: companyName || normalizedSymbol,
      sectorName: sectorName || "EQUITY",
      ldcp: resolvedPrevClose,
      open: resolvedOpen,
      high: resolvedHigh,
      low: resolvedLow,
      current: lastPrice,
      change,
      changePct,
      volume: Math.max(0, volume),
      asOfEpochSec: nowEpochSec,
    });

    return {
      lastPrice,
      previousClose: resolvedPrevClose,
      openPrice: resolvedOpen,
      highPrice: resolvedHigh,
      lowPrice: resolvedLow,
      volume: Math.max(0, volume),
      asOfEpochSec: nowEpochSec,
    };
  } catch {
    return null;
  }
}

export async function getAggregateMarketActivityFallback(): Promise<{
  volume: number;
  valueTraded: number;
}> {
  const quotesMap = await ensureConstituentQuotesLoaded(false);
  let totalVolume = 0;
  let totalValueTraded = 0;

  for (const item of quotesMap.values()) {
    const vol = Number.isFinite(item.volume) && item.volume > 0 ? item.volume : 0;
    const price =
      Number.isFinite(item.current) && item.current > 0
        ? item.current
        : Number.isFinite(item.ldcp) && item.ldcp > 0
          ? item.ldcp
          : 0;
    totalVolume += vol;
    totalValueTraded += vol * price;
  }

  return {
    volume: totalVolume,
    valueTraded: totalValueTraded,
  };
}

const KNOWN_INDEX_CODES = new Set([
  "KSE100",
  "KSE100PR",
  "ALLSHR",
  "KSE30",
  "KMI30",
  "BKTI",
  "OGTI",
  "KMIALLSHR",
  "PSXDIV20",
  "UPP9",
  "NITPGI",
  "NBPPGI",
  "MZNPI",
  "JSMFI",
  "ACI",
  "JSGBKTI",
  "MII30",
  "HBLTTI",
]);

function getYahooFinanceTicker(symbolOrCode: string): string | null {
  const normalized = symbolOrCode.trim().toUpperCase();
  if (KNOWN_INDEX_CODES.has(normalized)) {
    return null;
  }
  return `${normalized}.KA`;
}

async function fetchYahooEodRows(
  symbolOrCode: string
): Promise<PsxRawEodRow[] | null> {
  const ticker = getYahooFinanceTicker(symbolOrCode);
  if (!ticker) {
    return null;
  }

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(
      ticker
    )}?interval=1d&range=5y`;
    const response = await fetchWithTimeout(
      url,
      {
        headers: {
          Accept: "application/json",
        },
      },
      6_000
    );
    if (!response.ok) {
      return null;
    }

    const payload = (await response.json()) as {
      chart?: {
        result?: {
          timestamp?: number[];
          indicators?: {
            quote?: {
              open?: (number | null)[];
              close?: (number | null)[];
              volume?: (number | null)[];
            }[];
          };
        }[];
      };
    };

    const result = payload.chart?.result?.[0];
    const timestamps = result?.timestamp ?? [];
    const quote = result?.indicators?.quote?.[0];
    const opens = quote?.open ?? [];
    const closes = quote?.close ?? [];
    const volumes = quote?.volume ?? [];

    const rows: PsxRawEodRow[] = [];
    for (let index = timestamps.length - 1; index >= 0; index -= 1) {
      const ts = timestamps[index];
      const close = closes[index];
      const open = opens[index] ?? close;
      const vol = volumes[index] ?? 0;
      if (
        typeof ts === "number" &&
        Number.isFinite(ts) &&
        typeof close === "number" &&
        Number.isFinite(close) &&
        close > 0
      ) {
        rows.push([
          ts,
          Number(close.toFixed(2)),
          Math.max(0, Number(vol) || 0),
          typeof open === "number" && Number.isFinite(open) && open > 0
            ? Number(open.toFixed(2))
            : Number(close.toFixed(2)),
        ]);
      }
    }

    return rows.length >= 6 ? rows : null;
  } catch {
    return null;
  }
}

export type PsxHtmlQuoteFallback = {
  lastPrice: number;
  previousClose: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  volume: number;
  asOfEpochSec: number;
};

export async function fetchPsxHtmlQuoteFallback(
  symbol: string
): Promise<PsxHtmlQuoteFallback | null> {
  const normalized = symbol.trim().toUpperCase();
  if (normalized.length === 0 || KNOWN_INDEX_CODES.has(normalized)) {
    return null;
  }

  const constituentMap = await ensureConstituentQuotesLoaded(false);
  const constituentQuote = constituentMap.get(normalized);
  if (constituentQuote && constituentQuote.current > 0) {
    return {
      lastPrice: constituentQuote.current,
      previousClose: constituentQuote.ldcp,
      openPrice: constituentQuote.open,
      highPrice: constituentQuote.high,
      lowPrice: constituentQuote.low,
      volume: constituentQuote.volume,
      asOfEpochSec: constituentQuote.asOfEpochSec,
    };
  }

  return fetchCompanyQuoteFromHtml(normalized);
}

export async function fetchPsxIntradayRows(
  symbolOrCode: string
): Promise<PsxRawIntradayRow[]> {
  const normalized = symbolOrCode.trim().toUpperCase();
  const endpointUrl = `${PSX_INTRADAY_BASE_URL}/${encodeURIComponent(normalized)}`;

  const payload = await psxFetchJson<{
    status?: unknown;
    data?: unknown;
  }>(endpointUrl);

  if (
    (typeof payload.status !== "number" || payload.status === 1) &&
    Array.isArray(payload.data) &&
    payload.data.length > 0
  ) {
    return payload.data as PsxRawIntradayRow[];
  }

  throw new Error(`Intraday data unavailable for ${normalized}`);
}

export async function fetchPsxEodRows(
  symbolOrCode: string
): Promise<PsxRawEodRow[]> {
  const normalized = symbolOrCode.trim().toUpperCase();
  const endpointUrl = `${PSX_EOD_BASE_URL}/${encodeURIComponent(normalized)}`;

  try {
    const payload = await psxFetchJson<{
      status?: unknown;
      data?: unknown;
    }>(endpointUrl);

    if (
      (typeof payload.status !== "number" || payload.status === 1) &&
      Array.isArray(payload.data) &&
      payload.data.length > 0
    ) {
      return payload.data as PsxRawEodRow[];
    }
  } catch {
    // Fall back to Yahoo Finance EOD for equities if PSX EOD fails.
  }

  if (!KNOWN_INDEX_CODES.has(normalized)) {
    const yahooEod = await fetchYahooEodRows(normalized);
    if (yahooEod && yahooEod.length >= 6) {
      return yahooEod;
    }
  }

  throw new Error(`EOD data unavailable for ${normalized}`);
}
