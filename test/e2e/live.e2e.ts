// Against real systems: the server (process or container) on :8090, Prometheus with the
// monitoring-observability-stack rules on :9090, llm-gateway under traffic, and a
// Kubernetes API through `kubectl proxy` on :8001. This file plays the authorization
// server: it serves a JWKS on :8787 and signs the access tokens.
import { createServer, type Server } from "node:http";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MCP = process.env.E2E_MCP_URL ?? "http://127.0.0.1:8090/mcp";
const { publicKey, privateKey } = await generateKeyPair("RS256");
let jwks: Server;

beforeAll(async () => {
  const body = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "e2e", alg: "RS256", use: "sig" }] });
  jwks = createServer((_, res) => res.writeHead(200, { "content-type": "application/json" }).end(body));
  await new Promise<void>((resolve) => jwks.listen(8787, "127.0.0.1", resolve));
});
afterAll(() => new Promise<void>((resolve) => jwks.close(() => { resolve(); })));

async function client(scope: string): Promise<Client> {
  const token = await new SignJWT({ scope, client_id: "e2e" })
    .setProtectedHeader({ alg: "RS256", kid: "e2e" })
    .setIssuer("http://127.0.0.1:8787/")
    .setAudience(MCP)
    .setSubject("e2e-agent")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(privateKey);
  const c = new Client({ name: "e2e", version: "1.0.0" });
  await c.connect(new StreamableHTTPClientTransport(new URL(MCP), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return c;
}

async function eventually<T>(fn: () => Promise<T>, ok: (v: T) => boolean, timeoutMs = 120_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (ok(v) || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 5_000));
  }
}

describe("live backends", () => {
  it("reads a real Deployment through the Kubernetes API", async () => {
    const c = await client("platform:k8s.read");
    const r = await c.callTool({ name: "deployment_status", arguments: { namespace: "llm-gateway", name: "llm-gateway" } });
    const out = r.structuredContent as { found: boolean; ready: number; desired: number };
    expect(out.found).toBe(true);
    expect(out.ready).toBe(out.desired);
    await c.close();
  });

  it("reads the generated SLO rules from Prometheus", async () => {
    const c = await client("platform:slo.read");
    const r = await eventually(
      () => c.callTool({ name: "slo_status", arguments: { service: "llm-gateway" } }),
      (v) => ((v.structuredContent as { slos?: { budgetRemaining: number | null }[] } | undefined)?.slos ?? []).some((s) => s.budgetRemaining !== null),
    );
    const slos = (r.structuredContent as { slos: { slo: string; objective: number; budgetRemaining: number | null }[] }).slos;
    expect(slos.find((s) => s.slo === "availability")?.objective).toBe(0.995);
    expect(slos.find((s) => s.slo === "availability")?.budgetRemaining).not.toBeNull();
    await c.close();
  });

  it("reads real llm-gateway spend for the team", async () => {
    const c = await client("platform:finops.read");
    const r = await eventually(
      () => c.callTool({ name: "gateway_spend", arguments: { team: "slo-demo", window: "1h" } }),
      (v) => ((v.structuredContent as { teams?: { usd: number }[] } | undefined)?.teams?.[0]?.usd ?? 0) > 0,
    );
    const team = (r.structuredContent as { teams: { usd: number; inputTokens: number }[] }).teams[0];
    expect(team?.usd).toBeGreaterThan(0);
    expect(team?.inputTokens).toBeGreaterThan(0);
    await c.close();
  });

  it("denies a tool outside the token's scopes, end to end", async () => {
    const c = await client("platform:slo.read");
    const r = await c.callTool({ name: "gateway_spend", arguments: { team: "slo-demo" } });
    expect(r.isError).toBe(true);
    await c.close();
  });
});
