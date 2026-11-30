# ADR 0001: Governance lives in the server, not in the agent's prompt

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

An MCP server hands tools to agents that follow instructions from users, documents and
other tools. A prompt cannot enforce "only read the payments namespace" or "no more
than a few calls a second". Any policy that matters has to hold even when the agent is
wrong, confused or manipulated.

## Decision

Every tool call goes through one wrapper (`governed`) before and after it runs:

| Control | How |
|---|---|
| Scope per tool | `platform:k8s.read`, `platform:slo.read` or `platform:finops.read`, from the access token |
| Input validation | zod schemas (DNS-1123 names, a fixed set of windows), applied by the SDK before the tool runs |
| Allowlists | namespaces, services and teams from the server's config, checked before any backend call |
| Rate limit | token bucket per principal (default 60 a minute, burst 10) |
| Timeout | every backend call gets an abort signal (default 5 s) |
| Result cap | results over 16 KB are refused, not truncated |
| Error hygiene | backend errors reach the agent as a generic message; the detail goes only to the audit log |
| Audit | one JSON line per call: principal, client, tool, arguments, decision, outcome, reason, duration, result size |

All four tools are read-only and are annotated as such (`readOnlyHint`,
`destructiveHint: false`), and none returns raw API objects. A Deployment comes back
as replica counts, conditions and image names. Its environment variables, which may
hold secrets, never leave the server.

## Consequences

- A prompt-injected agent can at most read a summary it was already allowed to read.
- The audit log answers "which agent asked what, and was it allowed", including denials.
- Adding a tool means declaring its scope, schema and allowlist check. There is no
  ungoverned path to register one.
