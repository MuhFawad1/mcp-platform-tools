import { describe, expect, it } from "vitest";
import { DeniedError } from "../src/governance.js";
import { tools } from "../src/tools/index.js";
import { deps, vector } from "./helpers.js";

const signal = AbortSignal.timeout(1000);

describe("deployment_status", () => {
  it("summarises a deployment without exposing its spec", async () => {
    const { deps: d } = deps([
      (url) =>
        url.pathname === "/apis/apps/v1/namespaces/llm-gateway/deployments/llm-gateway"
          ? {
              metadata: { generation: 4 },
              spec: { replicas: 3, template: { spec: { containers: [{ image: "ghcr.io/muhfawad1/llm-gateway:0.1.2", env: [{ name: "SECRET", value: "x" }] }] } } },
              status: { observedGeneration: 4, readyReplicas: 3, updatedReplicas: 3, availableReplicas: 3, conditions: [{ type: "Available", status: "True", reason: "MinimumReplicasAvailable", message: "long" }] },
            }
          : undefined,
    ]);
    const out = await tools.deployment_status.run({ namespace: "llm-gateway", name: "llm-gateway" }, d, signal);
    expect(out).toMatchObject({ found: true, desired: 3, ready: 3, upToDate: true, images: ["ghcr.io/muhfawad1/llm-gateway:0.1.2"] });
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });

  it("refuses namespaces outside the allowlist before calling the API", async () => {
    const { deps: d } = deps([]);
    await expect(tools.deployment_status.run({ namespace: "kube-system", name: "coredns" }, d, signal)).rejects.toBeInstanceOf(DeniedError);
  });

  it("reports a missing deployment as not found", async () => {
    const { deps: d } = deps([() => 404]);
    expect(await tools.deployment_status.run({ namespace: "llm-gateway", name: "nope" }, d, signal)).toMatchObject({ found: false });
  });
});

describe("rollout_status", () => {
  it("reads the canary's phase, step and revisions", async () => {
    const { deps: d } = deps([
      (url) =>
        url.pathname.endsWith("/rollouts/llm-gateway")
          ? { spec: { strategy: { canary: { steps: [{}, {}, {}, {}, {}] } } }, status: { phase: "Degraded", currentStepIndex: 0, stableRS: "55f66bb48d", currentPodHash: "6bbbfc4949", abort: true, message: "RolloutAborted" } }
          : undefined,
    ]);
    const out = await tools.rollout_status.run({ namespace: "llm-gateway", name: "llm-gateway" }, d, signal);
    expect(out).toMatchObject({ phase: "Degraded", aborted: true, steps: 5, stableRevision: "55f66bb48d", currentRevision: "6bbbfc4949" });
  });
});

describe("defaults", () => {
  it("treats missing status fields as zero and a missing rollout as not found", async () => {
    const { deps: d } = deps([(url) => (url.pathname.includes("/deployments/") ? { spec: {}, metadata: {} } : 404)]);
    expect(await tools.deployment_status.run({ namespace: "llm-gateway", name: "x" }, d, signal)).toMatchObject({ desired: 0, ready: 0, images: [], conditions: [], upToDate: true });
    expect(await tools.rollout_status.run({ namespace: "llm-gateway", name: "x" }, d, signal)).toMatchObject({ found: false });
  });

  it("propagates backend failures other than not found", async () => {
    const { deps: d } = deps([]);
    await expect(tools.rollout_status.run({ namespace: "llm-gateway", name: "x" }, d, signal)).rejects.toThrow("500");
  });
});

describe("slo_status", () => {
  it("combines objective, budget, burn rates and firing alerts per SLO", async () => {
    const answers: Record<string, unknown> = {
      "slo:objective:ratio": vector([{ metric: { slo_name: "availability" }, value: 0.995 }, { metric: { slo_name: "upstream-latency" }, value: 0.95 }]),
      "slo:error_budget_remaining:ratio": vector([{ metric: { slo_name: "availability" }, value: 0.62 }]),
      "slo:burn_rate:ratio_rate1h": vector([{ metric: { slo_name: "availability" }, value: 15.1 }]),
      "slo:burn_rate:ratio_rate6h": vector([{ metric: { slo_name: "availability" }, value: 2.4 }]),
      ALERTS: vector([{ metric: { slo_name: "availability", alertname: "LlmGatewayAvailabilityFastBurn", severity: "page" }, value: 1 }]),
    };
    const { deps: d, queries } = deps([(url) => (url.pathname === "/api/v1/query" ? answers[(url.searchParams.get("query") ?? "").split("{")[0] ?? ""] : undefined)]);
    const out = await tools.slo_status.run({ service: "llm-gateway" }, d, signal);
    expect(out.slos[0]).toEqual({
      slo: "availability",
      objective: 0.995,
      budgetRemaining: 0.62,
      burnRate1h: 15.1,
      burnRate6h: 2.4,
      firingAlerts: [{ alert: "LlmGatewayAvailabilityFastBurn", severity: "page" }],
    });
    expect(out.slos[1]).toMatchObject({ slo: "upstream-latency", budgetRemaining: null });
    expect(queries).toContain('slo:error_budget_remaining:ratio{slo_service="llm-gateway"}');
  });

  it("refuses services outside the allowlist", async () => {
    const { deps: d, queries } = deps([]);
    await expect(tools.slo_status.run({ service: "billing" }, d, signal)).rejects.toBeInstanceOf(DeniedError);
    expect(queries).toEqual([]);
  });
});

describe("gateway_spend", () => {
  it("sums cost and tokens per team over the window, only for allowlisted teams", async () => {
    const { deps: d, queries } = deps([
      (url) => {
        const q = url.searchParams.get("query") ?? "";
        if (q.includes("llm_gateway_cost_usd_total"))
          return vector([
            { metric: { team: "payments", model: "claude-opus-5-5" }, value: 3.25 },
            { metric: { team: "payments", model: "anthropic.claude-opus-5-5" }, value: 1.5 },
          ]);
        if (q.includes("llm_gateway_tokens_total"))
          return vector([
            { metric: { team: "payments", direction: "prompt" }, value: 120000 },
            { metric: { team: "payments", direction: "completion" }, value: 30000 },
          ]);
        return undefined;
      },
    ]);
    const out = await tools.gateway_spend.run({ team: "payments", window: "7d" }, d, signal);
    expect(out.teams[0]).toMatchObject({ team: "payments", usd: 4.75, inputTokens: 120000, outputTokens: 30000 });
    expect(queries[0]).toBe('sum by (team, model) (increase(llm_gateway_cost_usd_total{team=~"payments"}[7d]))');
  });

  it("covers every allowlisted team when none is given", async () => {
    const { deps: d, queries } = deps([(url) => (url.pathname === "/api/v1/query" ? vector([]) : undefined)]);
    const out = await tools.gateway_spend.run({ window: "24h" }, d, signal);
    expect(out.teams.map((t) => [t.team, t.usd])).toEqual([["payments", 0], ["research", 0]]);
    expect(queries[0]).toContain('team=~"payments|research"');
  });

  it("refuses teams outside the allowlist", async () => {
    const { deps: d } = deps([]);
    await expect(tools.gateway_spend.run({ team: "marketing", window: "24h" }, d, signal)).rejects.toBeInstanceOf(DeniedError);
  });
});
