#!/usr/bin/env node
import { tokenVerifier } from "./auth.js";
import { Kubernetes } from "./backends/kubernetes.js";
import { Prometheus } from "./backends/prometheus.js";
import { configError, parseArgs } from "./cli.js";
import { type Config, loadConfig } from "./config.js";
import { RateLimiter, stdoutAudit } from "./governance.js";
import { createHttpServer } from "./http.js";

const action = parseArgs(process.argv.slice(2));
if (action.kind !== "serve") {
  (action.kind === "print" ? process.stdout : process.stderr).write(action.text);
  process.exit(action.kind === "print" ? 0 : 2);
}

const configPath = process.env.MCP_CONFIG ?? "config.json";
let config: Config;
try {
  config = loadConfig(configPath);
} catch (err) {
  process.stderr.write(configError(configPath, err));
  process.exit(1);
}

const deps = {
  config,
  prometheus: new Prometheus(config.prometheus.url),
  kubernetes: new Kubernetes(config.kubernetes.apiServer, config.kubernetes.tokenFile),
};
const governance = {
  limiter: new RateLimiter(config.rateLimit.perMinute, config.rateLimit.burst),
  audit: stdoutAudit,
  maxResultBytes: config.maxResultBytes,
  timeoutMs: config.backendTimeoutMs,
};
const server = createHttpServer(config, deps, governance, tokenVerifier(config));
server.listen(config.listen.port, config.listen.host, () => {
  process.stdout.write(`${JSON.stringify({ type: "start", listen: `${config.listen.host}:${config.listen.port}`, resource: config.resource })}\n`);
});
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
