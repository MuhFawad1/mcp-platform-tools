// HTTP front end: protected-resource metadata, health, and /mcp behind bearer auth.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SCOPES, type TokenVerifier } from "./auth.js";
import type { Config } from "./config.js";
import type { Governance } from "./governance.js";
import { buildServer } from "./server.js";
import type { Deps } from "./tools/index.js";

const MAX_BODY = 64 * 1024;
const METADATA_PATH = "/.well-known/oauth-protected-resource";

function json(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new RangeError("body too large");
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

export function createHttpServer(config: Config, deps: Deps, g: Governance, verify: TokenVerifier): Server {
  const metadataUrl = new URL(METADATA_PATH, config.resource).toString();
  const challenge = (error: string) => ({ "www-authenticate": `Bearer error="${error}", resource_metadata="${metadataUrl}"` });

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (req.method === "GET" && path === "/healthz") { json(res, 200, { status: "ok" }); return; }
    if (req.method === "GET" && path === METADATA_PATH) {
      json(res, 200, {
        resource: config.resource,
        authorization_servers: [config.auth.issuer],
        scopes_supported: Object.values(SCOPES),
        bearer_methods_supported: ["header"],
        resource_name: "Platform status tools (read-only)",
      }); return;
    }
    if (path !== "/mcp") { json(res, 404, { error: "not found" }); return; }
    // DNS-rebinding protection: browsers send Origin; only listed origins may call.
    const origin = req.headers.origin;
    if (origin && !config.allowedOrigins.includes(origin)) { json(res, 403, { error: "origin not allowed" }); return; }
    if (req.method !== "POST") { json(res, 405, { error: "stateless server: POST only" }, { allow: "POST" }); return; }

    const header = req.headers.authorization ?? "";
    if (!header.startsWith("Bearer ")) { json(res, 401, { error: "missing bearer token" }, challenge("invalid_request")); return; }
    let auth;
    try {
      auth = await verify(header.slice("Bearer ".length));
    } catch {
      json(res, 401, { error: "invalid token" }, challenge("invalid_token")); return;
    }

    let body: unknown;
    try {
      body = await readBody(req);
    } catch (err) {
      json(res, err instanceof RangeError ? 413 : 400, { error: err instanceof RangeError ? "body too large" : "invalid JSON" }); return;
    }

    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = buildServer(deps, g);
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(Object.assign(req, { auth }), res, body);
  }

  return createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) json(res, 500, { error: "internal error" });
    });
  });
}
