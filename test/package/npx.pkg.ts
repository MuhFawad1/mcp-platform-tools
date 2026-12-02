// The npm package, run the way users run it: `npx` into an empty directory with an empty
// npm cache, so nothing comes from this repository except the package itself.
// PACKAGE_SPEC picks what to install: by default a tarball from `npm pack` (CI), or a
// published version such as @muhfawad1/mcp-platform-tools@0.2.0 (release, after publishing).
// This file also plays the authorization server: it serves a JWKS and signs the tokens.
import { type ChildProcess, execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const work = mkdtempSync(join(tmpdir(), "mcp-npx-"));
const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const spec = process.env.PACKAGE_SPEC ?? pack();
const env = { ...process.env, npm_config_cache: join(work, "npm-cache"), npm_config_update_notifier: "false" };
const npx = ["--yes", "--package", spec, "mcp-platform-tools"];

function pack(): string {
  const out = execFileSync("npm", ["pack", "--json", "--pack-destination", work], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const [{ filename }] = JSON.parse(out) as [{ filename: string }];
  return join(work, filename);
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const { publicKey, privateKey } = await generateKeyPair("RS256");
let jwks: Server;
let issuer: string;
let resource: string;
let server: ChildProcess | undefined;

beforeAll(async () => {
  const body = JSON.stringify({ keys: [{ ...(await exportJWK(publicKey)), kid: "pkg", alg: "RS256", use: "sig" }] });
  jwks = createServer((_, res) => res.writeHead(200, { "content-type": "application/json" }).end(body));
  issuer = `http://127.0.0.1:${await listen(jwks)}/`;
  const port = await freePort();
  resource = `http://127.0.0.1:${port}/mcp`;
  writeFileSync(join(work, "config.json"), JSON.stringify({
    listen: { host: "127.0.0.1", port },
    resource,
    auth: { issuer, jwksUrl: `${issuer}jwks` },
    allow: { namespaces: ["llm-gateway"], services: ["llm-gateway"], teams: ["payments"] },
    // Listing tools reads no backend; these only have to be valid URLs.
    prometheus: { url: "http://127.0.0.1:9" },
    kubernetes: { apiServer: "http://127.0.0.1:9" },
  }));
});

afterAll(async () => {
  // npx runs the server as a child: stop the whole process group.
  if (server?.pid !== undefined) process.kill(-server.pid, "SIGTERM");
  await new Promise((resolve) => jwks.close(resolve));
});

async function token(scope: string): Promise<string> {
  return new SignJWT({ scope, client_id: "npx-test" })
    .setProtectedHeader({ alg: "RS256", kid: "pkg" })
    .setIssuer(issuer)
    .setAudience(resource)
    .setSubject("npx-test")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

describe(`npx ${spec}`, () => {
  it("installs and prints the released version", () => {
    const run = spawnSync("npx", [...npx, "--version"], { cwd: work, env, encoding: "utf8" });
    expect(run.stderr).not.toContain("ERR!");
    expect(run.status).toBe(0);
    expect(run.stdout.trim()).toBe(version);
  });

  it("explains a missing config instead of crashing", () => {
    const run = spawnSync("npx", npx, { cwd: work, env: { ...env, MCP_CONFIG: join(work, "missing.json") }, encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("the file does not exist. Set MCP_CONFIG");
  });

  it("starts and answers tools/list for a valid token", async () => {
    const proc = spawn("npx", npx, { cwd: work, env: { ...env, MCP_CONFIG: join(work, "config.json") }, detached: true });
    server = proc;
    proc.stderr.pipe(process.stderr);
    await new Promise<void>((resolve, reject) => {
      proc.stdout.on("data", (chunk: Buffer) => { if (chunk.toString().includes('"type":"start"')) resolve(); });
      proc.on("exit", (code) => { reject(new Error(`server exited with ${String(code)}`)); });
    });

    const anonymous = await fetch(resource, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata=");

    const client = new Client({ name: "npx-test", version: "1.0.0" });
    const headers = { authorization: `Bearer ${await token("platform:k8s.read platform:slo.read platform:finops.read")}` };
    await client.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers } }));
    expect(client.getServerVersion()).toMatchObject({ name: "mcp-platform-tools", version });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["deployment_status", "gateway_spend", "rollout_status", "slo_status"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    await client.close();
  });
});
