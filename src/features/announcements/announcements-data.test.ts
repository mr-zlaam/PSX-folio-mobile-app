import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { resetPsxClientStateForTests } from "@/src/lib/psx-client";

const memoryFileStore = new Map<string, string>();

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
    const content = memoryFileStore.get(uri);
    if (content === undefined) {
      throw new Error(`File not found: ${uri}`);
    }
    return options?.encoding === "base64"
      ? Buffer.from(content, "utf8").toString("base64")
      : content;
  },
  writeAsStringAsync: async (uri: string, content: string) => {
    memoryFileStore.set(uri, content);
  },
}));

const { psxFetchHtml, psxPostForm } = await import("@/src/lib/psx-client");
const { getLatestPsxAnnouncements } = await import("./announcements-data");

const originalFetch = globalThis.fetch;

function makeHtmlWithToken(token: string): string {
  return `<!DOCTYPE html><html><head><script>window.__ps = {"_k":"${token}"};</script></head><body></body></html>`;
}

beforeEach(() => {
  memoryFileStore.clear();
  resetPsxClientStateForTests();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  resetPsxClientStateForTests();
});

describe("psxPostForm, psxFetchHtml, and announcements-data", () => {
  it("sends browser headers + X-Req-Id + Origin on psxPostForm and retries once with fresh _k after 403", async () => {
    let sessionCallCount = 0;
    const postAttempts: {
      headers: Record<string, string>;
      body: string;
    }[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        sessionCallCount += 1;
        return new Response(
          makeHtmlWithToken(sessionCallCount === 1 ? "stale-k" : "fresh-k"),
          { status: 200 }
        );
      }

      if (url === "https://dps.psx.com.pk/announcements") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        const body = typeof init?.body === "string" ? init.body : "";
        postAttempts.push({ headers, body });

        if (headers["X-Req-Id"] === "stale-k") {
          return new Response("", { status: 403 });
        }
        return new Response("<div>ok</div>", { status: 200 });
      }

      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const result = await psxPostForm("/announcements", {
      type: "E",
      page: "annc",
    });

    expect(result).toBe("<div>ok</div>");
    expect(postAttempts).toHaveLength(2);
    expect(postAttempts[0]?.headers["X-Req-Id"]).toBe("stale-k");
    expect(postAttempts[0]?.headers["X-Requested-With"]).toBe("XMLHttpRequest");
    expect(postAttempts[0]?.headers.Origin).toBe("https://dps.psx.com.pk");
    expect(postAttempts[0]?.headers["User-Agent"]).toContain("Mozilla/5.0");
    expect(postAttempts[1]?.headers["X-Req-Id"]).toBe("fresh-k");
  });

  it("ingests _k token from psxFetchHtml responses", async () => {
    let sawTokenFromHtml = "";

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/company/LUCK") {
        return new Response(makeHtmlWithToken("company-tok-99"), {
          status: 200,
        });
      }
      if (url === "https://dps.psx.com.pk/payouts") {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        sawTokenFromHtml = headers["X-Req-Id"] ?? "";
        return new Response("<div>payouts</div>", { status: 200 });
      }
      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;

    const html = await psxFetchHtml("https://dps.psx.com.pk/company/LUCK");
    expect(html).toContain("company-tok-99");

    await psxPostForm("/payouts", { symbol: "", count: "5", offset: "0" });
    expect(sawTokenFromHtml).toBe("company-tok-99");
  });

  it("fetches and parses PSX Notices, Company Announcements, Payouts, and Calendar", async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "https://dps.psx.com.pk/sector-summary") {
        return new Response(makeHtmlWithToken("live-k"), { status: 200 });
      }

      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers["X-Req-Id"] !== "live-k") {
        return new Response("", { status: 403 });
      }

      const body = typeof init?.body === "string" ? init.body : "";
      if (url === "https://dps.psx.com.pk/announcements" && body.includes("type=E")) {
        return new Response(
          `<table class="tbl"><tbody>
            <tr>
              <td>2026-11-27</td>
              <td>04:15 PM</td>
              <td>Suspension of Trading in Shares of XYZ</td>
              <td><a href="/download/document/123.pdf">PDF</a></td>
            </tr>
          </tbody></table>`,
          { status: 200 }
        );
      }

      if (url === "https://dps.psx.com.pk/announcements" && body.includes("type=C")) {
        return new Response(
          `<table id="announcementsTable"><tbody>
            <tr>
              <td>2026-11-27</td>
              <td>03:30 PM</td>
              <td data-order="LUCK"><strong>LUCK</strong></td>
              <td>Lucky Cement Limited</td>
              <td>Financial Results for the Quarter Ended</td>
              <td><a href="/download/document/456.pdf">PDF</a></td>
            </tr>
          </tbody></table>`,
          { status: 200 }
        );
      }

      if (url === "https://dps.psx.com.pk/payouts") {
        return new Response(
          `<table class="tbl"><tbody>
            <tr>
              <td data-order="EFERT">EFERT</td>
              <td>Engro Fertilizers Limited</td>
              <td>FERTILIZER</td>
              <td>40%(ii) (D)</td>
              <td>2026-11-27</td>
              <td>10/12/2026 - 12/12/2026</td>
            </tr>
          </tbody></table>`,
          { status: 200 }
        );
      }

      if (url === "https://dps.psx.com.pk/calendar") {
        return new Response(
          JSON.stringify({
            status: 1,
            message: "",
            data: [
              {
                id: 1,
                symbol: "MARI",
                name: "Mari Energies Limited",
                type: "EOGM",
                date: "2026-12-10",
                time: "10:00",
                city: "Islamabad",
                period_end: "2026-06-30",
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response("", { status: 404 });
    }) as unknown as typeof fetch;

    const psxNotices = await getLatestPsxAnnouncements("psxNotices");
    expect(psxNotices.source).toBe("live");
    expect(psxNotices.items).toHaveLength(1);
    expect(psxNotices.items[0]?.title).toBe(
      "Suspension of Trading in Shares of XYZ"
    );
    expect(psxNotices.items[0]?.pdfUrl).toBe(
      "https://dps.psx.com.pk/download/document/123.pdf"
    );

    const companyAnns = await getLatestPsxAnnouncements("companyAnnouncements");
    expect(companyAnns.source).toBe("live");
    expect(companyAnns.items[0]?.symbol).toBe("LUCK");

    const payouts = await getLatestPsxAnnouncements("payouts");
    expect(payouts.source).toBe("live");
    expect(payouts.items[0]?.symbol).toBe("EFERT");

    const calendar = await getLatestPsxAnnouncements("agmEogmCalendar");
    expect(calendar.source).toBe("live");
    expect(calendar.items[0]?.symbol).toBe("MARI");
  });
});
