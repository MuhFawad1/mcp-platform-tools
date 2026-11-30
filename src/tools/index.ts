// The four read-only tools. Each validates input with zod, checks it against the
// configured allowlist, and returns a small, typed summary rather than raw API objects.
import { z } from "zod";
import { SCOPES } from "../auth.js";
import type { Config } from "../config.js";
import { DeniedError } from "../governance.js";
import { NotFoundError, type Kubernetes } from "../backends/kubernetes.js";
import type { Prometheus } from "../backends/prometheus.js";
import { k8sName, windows } from "./schemas.js";

export type Deps = { config: Config; prometheus: Prometheus; kubernetes: Kubernetes };

function allowed(kind: string, value: string, list: string[]): void {
  if (!list.includes(value)) throw new DeniedError(`${kind} "${value}" is not in this server's allowlist`);
}

const notFound = (kind: string, ns: string, name: string) => ({ found: false, message: `no ${kind} ${ns}/${name}` });

export const tools = {
  deployment_status: {
    title: "Deployment status",
    description: "Rollout state of one Kubernetes Deployment: desired, ready, updated and available replicas, conditions and images. Read-only.",
    scope: SCOPES.k8s,
    input: { namespace: k8sName, name: k8sName },
    run: async ({ namespace, name }: { namespace: string; name: string }, d: Deps, signal: AbortSignal) => {
      allowed("namespace", namespace, d.config.allow.namespaces);
      try {
        const dep = await d.kubernetes.get(`/apis/apps/v1/namespaces/${namespace}/deployments/${name}`, signal);
        const s = dep.status ?? {};
        return {
          found: true,
          namespace,
          name,
          desired: dep.spec?.replicas ?? 0,
          ready: s.readyReplicas ?? 0,
          updated: s.updatedReplicas ?? 0,
          available: s.availableReplicas ?? 0,
          upToDate: (s.observedGeneration ?? 0) >= (dep.metadata?.generation ?? 0),
          images: (dep.spec?.template?.spec?.containers ?? []).map((c: { image: string }) => c.image),
          conditions: (s.conditions ?? []).map((c: Record<string, string>) => ({ type: c.type, status: c.status, reason: c.reason })),
        };
      } catch (err) {
        if (err instanceof NotFoundError) return notFound("deployment", namespace, name);
        throw err;
      }
    },
  },

  rollout_status: {
    title: "Canary rollout status",
    description: "State of one Argo Rollouts canary: phase, current step, stable and canary revisions, and whether it was aborted. Read-only.",
    scope: SCOPES.k8s,
    input: { namespace: k8sName, name: k8sName },
    run: async ({ namespace, name }: { namespace: string; name: string }, d: Deps, signal: AbortSignal) => {
      allowed("namespace", namespace, d.config.allow.namespaces);
      try {
        const ro = await d.kubernetes.get(`/apis/argoproj.io/v1alpha1/namespaces/${namespace}/rollouts/${name}`, signal);
        const s = ro.status ?? {};
        return {
          found: true,
          namespace,
          name,
          phase: s.phase ?? "Unknown",
          step: s.currentStepIndex ?? null,
          steps: ro.spec?.strategy?.canary?.steps?.length ?? null,
          stableRevision: s.stableRS ?? null,
          currentRevision: s.currentPodHash ?? null,
          aborted: Boolean(s.abort),
          message: s.message ?? "",
        };
      } catch (err) {
        if (err instanceof NotFoundError) return notFound("rollout", namespace, name);
        throw err;
      }
    },
  },

  slo_status: {
    title: "SLO and error budget",
    description: "Objective, error budget remaining, 1h and 6h burn rates, and firing burn-rate alerts for a service's SLOs (rules from monitoring-observability-stack). Read-only.",
    scope: SCOPES.slo,
    input: { service: k8sName },
    run: async ({ service }: { service: string }, d: Deps, signal: AbortSignal) => {
      allowed("service", service, d.config.allow.services);
      const sel = `slo_service="${service}"`;
      const [objective, remaining, burn1h, burn6h, alerts] = await Promise.all([
        d.prometheus.query(`slo:objective:ratio{${sel}}`, signal),
        d.prometheus.query(`slo:error_budget_remaining:ratio{${sel}}`, signal),
        d.prometheus.query(`slo:burn_rate:ratio_rate1h{${sel}}`, signal),
        d.prometheus.query(`slo:burn_rate:ratio_rate6h{${sel}}`, signal),
        d.prometheus.query(`ALERTS{alertstate="firing",${sel}}`, signal),
      ]);
      const by = (samples: typeof objective, slo: string) => samples.find((s) => s.labels.slo_name === slo)?.value ?? null;
      const slos = [...new Set(objective.map((s) => s.labels.slo_name ?? ""))].sort().map((slo) => ({
        slo,
        objective: by(objective, slo),
        budgetRemaining: by(remaining, slo),
        burnRate1h: by(burn1h, slo),
        burnRate6h: by(burn6h, slo),
        firingAlerts: alerts.filter((a) => a.labels.slo_name === slo).map((a) => ({ alert: a.labels.alertname, severity: a.labels.severity })),
      }));
      return { service, slos };
    },
  },

  gateway_spend: {
    title: "LLM spend per team",
    description: "Estimated llm-gateway spend in USD and tokens per team and upstream model over a window (1h, 24h, 7d, 30d). Read-only.",
    scope: SCOPES.finops,
    input: { team: k8sName.optional(), window: z.enum(windows).default("24h") },
    run: async ({ team, window }: { team?: string | undefined; window: (typeof windows)[number] }, d: Deps, signal: AbortSignal) => {
      const teams = team ? [team] : d.config.allow.teams;
      for (const t of teams) allowed("team", t, d.config.allow.teams);
      const sel = `team=~"${teams.join("|")}"`;
      const [cost, tokens] = await Promise.all([
        d.prometheus.query(`sum by (team, model) (increase(llm_gateway_cost_usd_total{${sel}}[${window}]))`, signal),
        d.prometheus.query(`sum by (team, direction) (increase(llm_gateway_tokens_total{${sel}}[${window}]))`, signal),
      ]);
      const round = (v: number) => Math.round(v * 10_000) / 10_000;
      return {
        window,
        teams: teams.map((t) => ({
          team: t,
          usd: round(cost.filter((s) => s.labels.team === t).reduce((a, s) => a + s.value, 0)),
          byModel: cost.filter((s) => s.labels.team === t).map((s) => ({ model: s.labels.model, usd: round(s.value) })),
          inputTokens: Math.round(tokens.find((s) => s.labels.team === t && s.labels.direction === "prompt")?.value ?? 0),
          outputTokens: Math.round(tokens.find((s) => s.labels.team === t && s.labels.direction === "completion")?.value ?? 0),
        })),
      };
    },
  },
} as const;
