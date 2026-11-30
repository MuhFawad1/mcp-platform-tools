import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { ConfigSchema, type Config } from "../src/config.js";
import { Kubernetes } from "../src/backends/kubernetes.js";
import { Prometheus } from "../src/backends/prometheus.js";
import { RateLimiter, type AuditRecord, type Governance } from "../src/governance.js";
import type { Deps } from "../src/tools/index.js";

export const config: Config = ConfigSchema.parse({
  resource: "https://mcp.platform.example/mcp",
  auth: { issuer: "https://login.example/", jwksUrl: "https://login.example/jwks" },
  allow: { namespaces: ["llm-gateway"], services: ["llm-gateway"], teams: ["payments", "research"] },
  prometheus: { url: "http://prometheus.test" },
  kubernetes: { apiServer: "http://kubernetes.test" },
});

export async function keys() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" };
  const jwks = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: JWTPayload, opts: { aud?: string; iss?: string; exp?: string } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setIssuer(opts.iss ?? config.auth.issuer)
      .setAudience(opts.aud ?? config.resource)
      .setSubject(claims.sub ?? "agent-1")
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "5m")
      .sign(privateKey);
  return { jwks, sign };
}

type Route = (url: URL) => unknown;

export function fakeFetch(routes: Route[]): typeof fetch {
  return ((input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : input);
    for (const route of routes) {
      const body = route(url);
      if (body === 404) return Promise.resolve(new Response("{}", { status: 404 }));
      if (body !== undefined) return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    }
    return Promise.resolve(new Response("no route", { status: 500 }));
  });
}

export const vector = (result: { metric: Record<string, string>; value: number }[]) => ({
  status: "success",
  data: { resultType: "vector", result: result.map((r) => ({ metric: r.metric, value: [1_700_000_000, String(r.value)] })) },
});

export function deps(routes: Route[]): { deps: Deps; queries: string[] } {
  const queries: string[] = [];
  const record: Route = (url) => {
    if (url.pathname === "/api/v1/query") queries.push(url.searchParams.get("query") ?? "");
    return undefined;
  };
  const f = fakeFetch([record, ...routes]);
  return { deps: { config, prometheus: new Prometheus(config.prometheus.url, f), kubernetes: new Kubernetes(config.kubernetes.apiServer, undefined, f) }, queries };
}

export function governance(overrides: Partial<Governance> = {}): { g: Governance; audit: AuditRecord[] } {
  const audit: AuditRecord[] = [];
  return { audit, g: { limiter: new RateLimiter(60, 10), audit: (r) => audit.push(r), maxResultBytes: 16_384, timeoutMs: 1_000, ...overrides } };
}
