import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Kubernetes, NotFoundError } from "../src/backends/kubernetes.js";
import { Prometheus } from "../src/backends/prometheus.js";

const signal = AbortSignal.timeout(1000);
const respond = (status: number, body: unknown, seen?: Headers[]) =>
  ((_: unknown, init?: RequestInit) => {
    seen?.push(new Headers(init?.headers));
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  }) as typeof fetch;

describe("Prometheus", () => {
  it("fails on HTTP errors and on non-vector results", async () => {
    await expect(new Prometheus("http://p", respond(503, {})).query("up", signal)).rejects.toThrow("503");
    await expect(new Prometheus("http://p", respond(200, { status: "success", data: { resultType: "matrix", result: [] } })).query("up", signal)).rejects.toThrow("unexpected");
  });
});

describe("Kubernetes", () => {
  it("sends the service-account token, re-read on every call", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sa-"));
    const tokenFile = join(dir, "token");
    writeFileSync(tokenFile, "first\n");
    const seen: Headers[] = [];
    const k = new Kubernetes("http://k", tokenFile, respond(200, {}, seen));
    await k.get("/x", signal);
    writeFileSync(tokenFile, "rotated");
    await k.get("/x", signal);
    expect(seen.map((h) => h.get("authorization"))).toEqual(["Bearer first", "Bearer rotated"]);
  });

  it("maps 404 to NotFoundError and other failures to errors", async () => {
    await expect(new Kubernetes("http://k", undefined, respond(404, {})).get("/x", signal)).rejects.toBeInstanceOf(NotFoundError);
    await expect(new Kubernetes("http://k", undefined, respond(403, {})).get("/x", signal)).rejects.toThrow("403");
  });
});
