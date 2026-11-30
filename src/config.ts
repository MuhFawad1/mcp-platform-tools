// Server configuration: one JSON file (MCP_CONFIG), validated before the server starts.
import { readFileSync } from "node:fs";
import { z } from "zod";

const name = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/, "a lowercase DNS-1123 label");

export const ConfigSchema = z.strictObject({
  listen: z.strictObject({ host: z.string().default("0.0.0.0"), port: z.number().int().min(1).max(65535).default(8080) }).default({ host: "0.0.0.0", port: 8080 }),
  // The MCP server's own URL: the audience tokens must carry (RFC 8707) and the
  // "resource" in its protected-resource metadata (RFC 9728).
  resource: z.url(),
  auth: z.strictObject({
    issuer: z.url(),
    jwksUrl: z.url(),
    algorithms: z.array(z.enum(["RS256", "ES256", "EdDSA"])).default(["RS256", "ES256"]),
  }),
  allowedOrigins: z.array(z.string()).default([]),
  allow: z.strictObject({
    namespaces: z.array(name).min(1),
    services: z.array(name).min(1),
    teams: z.array(name).min(1),
  }),
  rateLimit: z.strictObject({ perMinute: z.number().int().min(1).default(60), burst: z.number().int().min(1).default(10) }).default({ perMinute: 60, burst: 10 }),
  maxResultBytes: z.number().int().min(1024).default(16_384),
  backendTimeoutMs: z.number().int().min(100).default(5_000),
  prometheus: z.strictObject({ url: z.url() }),
  kubernetes: z.strictObject({
    apiServer: z.url(),
    tokenFile: z.string().optional(), // in a pod: /var/run/secrets/kubernetes.io/serviceaccount/token
  }),
});

export type Config = z.infer<typeof ConfigSchema>;

export function loadConfig(path = process.env.MCP_CONFIG ?? "config.json"): Config {
  return ConfigSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}
