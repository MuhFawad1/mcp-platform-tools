import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { configError, parseArgs, USAGE } from "../src/cli.js";
import { ConfigSchema } from "../src/config.js";

describe("command line", () => {
  it("serves with no arguments", () => {
    expect(parseArgs([])).toEqual({ kind: "serve" });
  });

  it("prints usage and the package version", () => {
    const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(parseArgs(["--help"])).toEqual({ kind: "print", text: USAGE });
    expect(parseArgs(["--version"])).toEqual({ kind: "print", text: `${version}\n` });
  });

  it("refuses unknown arguments instead of ignoring them", () => {
    const action = parseArgs(["--port", "9000"]);
    expect(action.kind).toBe("fail");
    expect(action.kind === "fail" && action.text).toContain("unknown arguments: --port 9000");
  });
});

describe("config errors", () => {
  it("names the missing file and the MCP_CONFIG variable", () => {
    const err = Object.assign(new Error("ENOENT: no such file or directory"), { code: "ENOENT" });
    const text = configError("config.json", err);
    expect(text).toContain("cannot start with config config.json: the file does not exist");
    expect(text).toContain("Set MCP_CONFIG");
  });

  it("points at the invalid field", () => {
    const parsed = ConfigSchema.safeParse({ resource: "not a url" });
    expect(parsed.success).toBe(false);
    const text = configError("/etc/mcp/config.json", parsed.error);
    expect(text).toContain("is not a valid config");
    expect(text).toContain("resource");
    expect(text).toContain("auth");
  });

  it("reports broken JSON and other errors in one line", () => {
    expect(configError("c.json", new SyntaxError("Unexpected token"))).toContain("is not valid JSON (Unexpected token)");
    expect(configError("c.json", new Error("EACCES: permission denied"))).toBe("mcp-platform-tools: cannot start with config c.json: EACCES: permission denied\n");
  });
});
