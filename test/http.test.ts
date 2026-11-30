import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tokenVerifier } from "../src/auth.js";
import { createHttpServer } from "../src/http.js";
import { config, deps, governance, keys, vector } from "./helpers.js";

describe("MCP over Streamable HTTP", async () => {
  const { jwks, sign } = await keys();
  const { g, audit } = governance();
  const { deps: d } = deps([(url) => (url.pathname === "/api/v1/query" ? vector([{ metric: { slo_name: "availability" }, value: 0.995 }]) : undefined)]);
  const server = createHttpServer(config, d, g, tokenVerifier(config, jwks));
  let base = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => { resolve(); })));

  async function connect(scope: string) {
    const token = await sign({ sub: "agent-1", client_id: "sre-copilot", scope });
    const client = new Client({ name: "test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
    return client;
  }

  it("publishes protected-resource metadata (RFC 9728)", async () => {
    const meta = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
    expect(meta).toMatchObject({ resource: config.resource, authorization_servers: [config.auth.issuer], bearer_methods_supported: ["header"] });
  });

  it("answers 401 with a resource_metadata challenge without a valid token", async () => {
    const res = await fetch(`${base}/mcp`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('resource_metadata="https://mcp.platform.example/.well-known/oauth-protected-resource"');
    const bad = await fetch(`${base}/mcp`, { method: "POST", body: "{}", headers: { authorization: "Bearer not-a-jwt" } });
    expect(bad.status).toBe(401);
  });

  it("answers 404, 405, 400 and 413 for the wrong path, method, body and size", async () => {
    const token = await sign({ scope: "platform:slo.read" });
    const auth = { authorization: `Bearer ${token}` };
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/mcp`, { headers: auth })).status).toBe(405);
    expect((await fetch(`${base}/mcp`, { method: "POST", body: "{not json", headers: auth })).status).toBe(400);
    expect((await fetch(`${base}/mcp`, { method: "POST", body: "x".repeat(70_000), headers: auth })).status).toBe(413);
    expect(await (await fetch(`${base}/healthz`)).json()).toEqual({ status: "ok" });
  });

  it("rejects browser origins that are not allowlisted (DNS rebinding)", async () => {
    const token = await sign({ scope: "platform:slo.read" });
    const res = await fetch(`${base}/mcp`, { method: "POST", body: "{}", headers: { authorization: `Bearer ${token}`, origin: "http://evil.example" } });
    expect(res.status).toBe(403);
  });

  it("lists four read-only tools", async () => {
    const client = await connect("platform:slo.read");
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["deployment_status", "gateway_spend", "rollout_status", "slo_status"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true && t.annotations.destructiveHint === false)).toBe(true);
    await client.close();
  });

  it("runs a tool within its scope, denies one outside it, and rejects bad input", async () => {
    const client = await connect("platform:slo.read");
    const ok = await client.callTool({ name: "slo_status", arguments: { service: "llm-gateway" } });
    expect(ok.isError).toBeFalsy();
    expect((ok.structuredContent as { slos: unknown[] }).slos).toHaveLength(1);

    const denied = await client.callTool({ name: "gateway_spend", arguments: { team: "payments" } });
    expect(denied.isError).toBe(true);

    const invalid = await client.callTool({ name: "slo_status", arguments: { service: "Robert'); DROP" } });
    expect(invalid.isError).toBe(true);
    expect(audit.map((a) => [a.tool, a.outcome])).toEqual([
      ["slo_status", "ok"],
      ["gateway_spend", "denied"],
    ]);
    await client.close();
  });
});
