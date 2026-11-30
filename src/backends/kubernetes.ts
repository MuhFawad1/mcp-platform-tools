// Read-only GETs against the Kubernetes API with the server's own service-account token.
// The server's RBAC grants get on deployments and rollouts in allowlisted namespaces only.
import { readFile } from "node:fs/promises";
import type { Fetch } from "./prometheus.js";

export class NotFoundError extends Error {}

export class Kubernetes {
  constructor(
    private readonly apiServer: string,
    private readonly tokenFile: string | undefined,
    private readonly fetchImpl: Fetch = fetch,
  ) {}

  async get(path: string, signal: AbortSignal): Promise<Record<string, any>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.tokenFile) headers.authorization = `Bearer ${(await readFile(this.tokenFile, "utf8")).trim()}`; // re-read: tokens rotate
    const res = await this.fetchImpl(new URL(path, this.apiServer), { signal, headers });
    if (res.status === 404) throw new NotFoundError("not found");
    if (!res.ok) throw new Error(`kubernetes answered ${res.status}`);
    return (await res.json()) as Record<string, any>;
  }
}
