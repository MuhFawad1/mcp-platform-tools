import { describe, expect, it } from "vitest";
import { governed, RateLimiter } from "../src/governance.js";
import { governance } from "./helpers.js";

const auth = { token: "t", clientId: "sre-copilot", scopes: ["platform:k8s.read"], extra: { subject: "agent-1" } };

describe("governance", () => {
  it("denies a call without the tool's scope, and audits it", async () => {
    const { g, audit } = governance();
    const result = await governed(g, "slo_status", "platform:slo.read", { service: "x" }, auth, () => Promise.resolve({ ok: true }));
    expect(result.isError).toBe(true);
    expect(audit[0]).toMatchObject({ tool: "slo_status", principal: "agent-1", decision: "deny", outcome: "denied", reason: "missing scope platform:slo.read" });
  });

  it("audits successful calls with the principal, args and result size", async () => {
    const { g, audit } = governance();
    const result = await governed(g, "deployment_status", "platform:k8s.read", { namespace: "llm-gateway" }, auth, () => Promise.resolve({ ready: 3 }));
    expect(result.structuredContent).toEqual({ ready: 3 });
    expect(audit[0]).toMatchObject({ decision: "allow", outcome: "ok", client: "sre-copilot", args: { namespace: "llm-gateway" }, resultBytes: 11 });
  });

  it("rate-limits per principal", async () => {
    let now = 0;
    const { g, audit } = governance({ limiter: new RateLimiter(60, 2, () => now) });
    const call = () => governed(g, "deployment_status", "platform:k8s.read", {}, auth, () => Promise.resolve({}));
    await call();
    await call();
    expect((await call()).isError).toBe(true);
    expect(audit.at(-1)?.outcome).toBe("rate_limited");
    now += 1_000; // one token per second at 60/min
    expect((await call()).isError).toBeUndefined();
  });

  it("caps result size and hides backend error details from the model", async () => {
    const { g, audit } = governance({ maxResultBytes: 1024 });
    const big = await governed(g, "t", "platform:k8s.read", {}, auth, () => Promise.resolve({ blob: "x".repeat(2000) }));
    expect(big.isError).toBe(true);
    const failed = await governed(g, "t", "platform:k8s.read", {}, auth, () => Promise.reject(new Error("connect ECONNREFUSED 10.0.0.1:6443 token=secret")));
    expect(JSON.stringify(failed.content)).not.toContain("secret");
    expect(audit.at(-1)?.reason).toContain("ECONNREFUSED");
  });
});
