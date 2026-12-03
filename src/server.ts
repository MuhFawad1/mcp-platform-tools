// One MCP server per request (stateless Streamable HTTP): tools are registered with
// read-only annotations and every call goes through governance.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import { version } from "./cli.js";
import { governed, type Governance } from "./governance.js";
import { tools, type Deps } from "./tools/index.js";

// Read once from package.json, so the version clients see is the one that was released.
export const VERSION = version();

// The SDK validates arguments against each tool's own zod shape before calling run, so
// the registry can hold every tool under one function type.
type Run = (args: Record<string, unknown>, deps: Deps, signal: AbortSignal) => Promise<Record<string, unknown>>;
type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

export function buildServer(deps: Deps, g: Governance): McpServer {
  const server = new McpServer(
    { name: "mcp-platform-tools", version: VERSION },
    { instructions: "Read-only platform status: Kubernetes deployments and canaries, SLO error budgets, and LLM spend per team." },
  );
  for (const [name, tool] of Object.entries(tools)) {
    const run = tool.run as unknown as Run;
    server.registerTool(
      name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.input,
        annotations: { title: tool.title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      async (args: Record<string, unknown>, extra: Extra) =>
        governed(g, name, tool.scope, args, extra.authInfo, (signal) => run(args, deps, signal)),
    );
  }
  return server;
}
