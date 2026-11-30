// Instant queries against the Prometheus HTTP API. Callers pass label values that were
// already validated against an allowlist; nothing from a model is interpolated raw.
export type Sample = { labels: Record<string, string>; value: number };
export type Fetch = typeof fetch;

export class Prometheus {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async query(promql: string, signal: AbortSignal): Promise<Sample[]> {
    const url = new URL("/api/v1/query", this.baseUrl);
    url.searchParams.set("query", promql);
    const res = await this.fetchImpl(url, { signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`prometheus answered ${res.status}`);
    const body = (await res.json()) as { status: string; data?: { resultType: string; result: { metric: Record<string, string>; value: [number, string] }[] } };
    if (body.status !== "success" || body.data?.resultType !== "vector") throw new Error("unexpected prometheus response");
    return body.data.result.map((r) => ({ labels: r.metric, value: Number(r.value[1]) }));
  }
}
