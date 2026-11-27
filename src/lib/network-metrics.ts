export type NetworkMetricEntry = {
  url: string;
  method: "GET" | "POST" | "HEAD";
  durationMs: number;
  status: number | null;
  ok: boolean;
  cacheHit: boolean;
  deduped: boolean;
  timestamp: number;
};

export type NetworkMetricsSummary = {
  total: number;
  liveRequests: number;
  cacheHits: number;
  dedupedHits: number;
  failures: number;
  avgLiveDurationMs: number;
  maxLiveDurationMs: number;
};

const MAX_METRIC_ENTRIES = 200;
const entries: NetworkMetricEntry[] = [];

export function recordNetworkMetric(
  entry: Omit<NetworkMetricEntry, "timestamp"> & { timestamp?: number }
): void {
  if (entries.length >= MAX_METRIC_ENTRIES) {
    entries.shift();
  }

  entries.push({
    ...entry,
    durationMs: Math.max(0, Math.round(entry.durationMs * 100) / 100),
    timestamp: entry.timestamp ?? Date.now(),
  });
}

export function getNetworkMetrics(): readonly NetworkMetricEntry[] {
  return [...entries];
}

export function getNetworkMetricsSummary(): NetworkMetricsSummary {
  let liveRequests = 0;
  let cacheHits = 0;
  let dedupedHits = 0;
  let failures = 0;
  let liveDurationSumMs = 0;
  let maxLiveDurationMs = 0;

  for (const entry of entries) {
    if (entry.cacheHit) {
      cacheHits += 1;
      continue;
    }
    if (entry.deduped) {
      dedupedHits += 1;
      continue;
    }

    liveRequests += 1;
    liveDurationSumMs += entry.durationMs;
    if (entry.durationMs > maxLiveDurationMs) {
      maxLiveDurationMs = entry.durationMs;
    }
    if (!entry.ok) {
      failures += 1;
    }
  }

  return {
    total: entries.length,
    liveRequests,
    cacheHits,
    dedupedHits,
    failures,
    avgLiveDurationMs:
      liveRequests > 0 ? Math.round((liveDurationSumMs / liveRequests) * 100) / 100 : 0,
    maxLiveDurationMs,
  };
}

export function resetNetworkMetrics(): void {
  entries.length = 0;
}
