import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  fetchPsxEodRows,
  fetchPsxIntradayRows,
  psxFetchJson,
  resetPsxClientStateForTests,
} from "./psx-client";

const originalFetch = globalThis.fetch;

function makeHtmlWithToken(token: string): string {
  return `<!DOCTYPE html><html><head><script>window.__ps = {"_k":"${token}"};</script></head><body></body></html>`;
}

describe("psx-client", () => {
  beforeEach(() => {
    resetPsxClientStateForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    resetPsxClientStateForTests();
  });

  it("fetches _k from PSX home, sends X-Req-Id, and returns JSON", async () => {
    const seenHeaders: Record<string, string>[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        return new Response(makeHtmlWithToken("tok-123"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/OGDC") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        seenHeaders.push(headers);
        return new Response(
          JSON.stringify({
            status: 1,
            data: [
              [1795780197, 310.02, 50],
              [1795780149, 309.5, 20],
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const result = await psxFetchJson<{ status: number; data: unknown[] }>(
      "https://dps.psx.com.pk/timeseries/int/OGDC"
    );

    expect(result.status).toBe(1);
    expect(result.data).toHaveLength(2);
    expect(seenHeaders).toHaveLength(1);
    expect(seenHeaders[0]?.["X-Req-Id"]).toBe("tok-123");
    expect(seenHeaders[0]?.["User-Agent"]).toContain("Mozilla/5.0");
    expect(seenHeaders[0]?.Referer).toBe("https://dps.psx.com.pk/");
  });

  it("retries once with a refreshed X-Req-Id when PSX returns 404 HTML for a stale token", async () => {
    let homeCalls = 0;
    const reqIdsSent: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        homeCalls += 1;
        const token = homeCalls === 1 ? "stale-token" : "fresh-token";
        return new Response(makeHtmlWithToken(token), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/KSE100") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const reqId = headers["X-Req-Id"] ?? "";
        reqIdsSent.push(reqId);
        if (reqId === "stale-token") {
          return new Response("<!DOCTYPE html><html>404</html>", { status: 404 });
        }
        return new Response(
          JSON.stringify({
            status: 1,
            data: [[1795777200, 177663.89, 23558, 177000]],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const payload = await psxFetchJson<{ status: number; data: unknown[] }>(
      "https://dps.psx.com.pk/timeseries/eod/KSE100"
    );

    expect(reqIdsSent).toEqual(["stale-token", "fresh-token"]);
    expect(payload.data).toHaveLength(1);
  });

  it("does not trip the circuit breaker on timeout/abort errors", async () => {
    let timeseriesCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        return new Response(makeHtmlWithToken("tok-abc"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/timeseries/int/MEBL") {
        timeseriesCalls += 1;
        if (timeseriesCalls === 1) {
          const abortErr = new Error("The operation was aborted");
          abortErr.name = "AbortError";
          throw abortErr;
        }
        return new Response(
          JSON.stringify({
            status: 1,
            data: [[1795780000, 240.5, 100]],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    await expect(
      psxFetchJson("https://dps.psx.com.pk/timeseries/int/MEBL")
    ).rejects.toThrow("aborted");

    const retryResult = await psxFetchJson<{ status: number; data: unknown[] }>(
      "https://dps.psx.com.pk/timeseries/int/MEBL"
    );
    expect(retryResult.data).toHaveLength(1);
    expect(timeseriesCalls).toBe(2);
  });

  it("deduplicates concurrent identical requests", async () => {
    let fetchCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        return new Response(makeHtmlWithToken("tok-dedupe"), { status: 200 });
      }
      if (url === "https://dps.psx.com.pk/timeseries/eod/FFC") {
        fetchCount += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return new Response(
          JSON.stringify({
            status: 1,
            data: [[1795777200, 315.2, 5000, 312.0]],
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const [first, second, third] = await Promise.all([
      psxFetchJson("https://dps.psx.com.pk/timeseries/eod/FFC"),
      psxFetchJson("https://dps.psx.com.pk/timeseries/eod/FFC"),
      psxFetchJson("https://dps.psx.com.pk/timeseries/eod/FFC"),
    ]);

    expect(fetchCount).toBe(1);
    expect(first).toEqual(second);
    expect(second).toEqual(third);
  });

  it("throws instead of returning synthetic rows when PSX intraday fails", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        return new Response(makeHtmlWithToken("tok-fail"), { status: 200 });
      }
      return new Response("<!DOCTYPE html><html>Error</html>", { status: 500 });
    }) as typeof fetch;

    await expect(fetchPsxIntradayRows("OGDC")).rejects.toThrow(
      "PSX JSON endpoint unavailable"
    );
  });

  it("throws instead of returning synthetic rows when PSX index EOD fails", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/") {
        return new Response(makeHtmlWithToken("tok-idx-fail"), { status: 200 });
      }
      return new Response("<!DOCTYPE html><html>Error</html>", { status: 500 });
    }) as typeof fetch;

    await expect(fetchPsxEodRows("KSE100")).rejects.toThrow(
      "EOD data unavailable for KSE100"
    );
  });
});
