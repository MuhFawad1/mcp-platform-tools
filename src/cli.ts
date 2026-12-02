// Command line: --help, --version, and a readable message when the config can't be loaded.
import { readFileSync } from "node:fs";
import { z } from "zod";

export const USAGE = `Usage: mcp-platform-tools [--help | --version]

Starts the MCP server over Streamable HTTP (POST /mcp, bearer token required).
All settings come from one JSON file:

  MCP_CONFIG  path to the config file (default: ./config.json)

Config reference: https://github.com/MuhFawad1/mcp-platform-tools#configuration
`;

export function version(): string {
  // dist/cli.js -> ../package.json, both from npm and in the container image.
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  return pkg.version;
}

export type Action = { kind: "serve" } | { kind: "print"; text: string } | { kind: "fail"; text: string };

export function parseArgs(args: readonly string[]): Action {
  if (args.length === 0) return { kind: "serve" };
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return { kind: "print", text: USAGE };
  if (args.length === 1 && (args[0] === "--version" || args[0] === "-v")) return { kind: "print", text: `${version()}\n` };
  return { kind: "fail", text: `mcp-platform-tools: unknown arguments: ${args.join(" ")}\n\n${USAGE}` };
}

export function configError(path: string, err: unknown): string {
  const prefix = `mcp-platform-tools: cannot start with config ${path}`;
  if (err instanceof z.ZodError) return `${prefix}: it is not a valid config.\n${z.prettifyError(err)}\n`;
  if (err instanceof SyntaxError) return `${prefix}: it is not valid JSON (${err.message}).\n`;
  if (typeof err === "object" && err !== null && "code" in err && err.code === "ENOENT") {
    return `${prefix}: the file does not exist. Set MCP_CONFIG to the config file's path.\n\n${USAGE}`;
  }
  return `${prefix}: ${err instanceof Error ? err.message : String(err)}\n`;
}
