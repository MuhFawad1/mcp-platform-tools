// Every tool call passes through here: scope check, per-principal rate limit, a timeout,
// a cap on result size, and one JSON audit line whatever the outcome.
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type AuditRecord = {
  ts: string;
  principal: string;
  client: string;
  tool: string;
  args: Record<string, unknown>;
  decision: "allow" | "deny";
  outcome: "ok" | "error" | "denied" | "rate_limited";
  reason?: string;
  durationMs: number;
  resultBytes: number;
};

export type AuditSink = (record: AuditRecord) => void;
export const stdoutAudit: AuditSink = (r) => process.stdout.write(`${JSON.stringify({ type: "audit", ...r })}\n`);

export class DeniedError extends Error {}

export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private readonly perMinute: number,
    private readonly burst: number,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const t = this.now();
    const b = this.buckets.get(key) ?? { tokens: this.burst, at: t };
    b.tokens = Math.min(this.burst, b.tokens + ((t - b.at) / 60_000) * this.perMinute);
    b.at = t;
    this.buckets.set(key, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }
}

export type Governance = { limiter: RateLimiter; audit: AuditSink; maxResultBytes: number; timeoutMs: number };

function text(result: unknown, isError = false): CallToolResult {
  const body = typeof result === "string" ? result : JSON.stringify(result);
  return isError ? { isError, content: [{ type: "text", text: body }] } : { content: [{ type: "text", text: body }], structuredContent: result as Record<string, unknown> };
}

export async function governed(
  g: Governance,
  tool: string,
  scope: string,
  args: Record<string, unknown>,
  auth: AuthInfo | undefined,
  run: (signal: AbortSignal) => Promise<Record<string, unknown>>,
): Promise<CallToolResult> {
  const started = performance.now();
  const subject = auth?.extra?.subject;
  const principal = typeof subject === "string" ? subject : (auth?.clientId ?? "anonymous");
  const base = { ts: new Date().toISOString(), principal, client: auth?.clientId ?? "", tool, args };
  const finish = (decision: AuditRecord["decision"], outcome: AuditRecord["outcome"], resultBytes: number, reason?: string) => { g.audit({ ...base, decision, outcome, resultBytes, durationMs: Math.round(performance.now() - started), ...(reason ? { reason } : {}) }); };

  if (!auth?.scopes.includes(scope)) {
    finish("deny", "denied", 0, `missing scope ${scope}`);
    return text(`Access denied: this tool needs the ${scope} scope.`, true);
  }
  if (!g.limiter.take(principal)) {
    finish("deny", "rate_limited", 0, "rate limit");
    return text("Rate limit exceeded; retry in a few seconds.", true);
  }
  try {
    const result = await run(AbortSignal.timeout(g.timeoutMs));
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (bytes > g.maxResultBytes) {
      finish("allow", "error", bytes, "result too large");
      return text(`Result too large (${bytes} bytes); narrow the request.`, true);
    }
    finish("allow", "ok", bytes);
    return text(result);
  } catch (err) {
    const denied = err instanceof DeniedError;
    const reason = err instanceof Error ? err.message : String(err);
    finish(denied ? "deny" : "allow", denied ? "denied" : "error", 0, reason);
    // Backend errors are summarised: no stack traces, URLs or tokens reach the model.
    return text(denied ? reason : "The platform backend did not answer; try again shortly.", true);
  }
}
