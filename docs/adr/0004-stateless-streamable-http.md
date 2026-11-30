# ADR 0004: Stateless Streamable HTTP, behind an Origin check

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The tools are request and response; nothing needs a session, server-sent
notifications or resumable streams. Sessions would pin a client to one replica and add
state to lose on every deploy.

## Decision

- Each POST to `/mcp` gets a fresh `McpServer` and transport
  (`sessionIdGenerator: undefined`, JSON responses), closed when the response ends.
  GET and DELETE answer 405.
- Request bodies are limited to 64 KB.
- DNS-rebinding protection: a request with an `Origin` header that is not in
  `allowedOrigins` gets 403. Browsers always send `Origin`; agents and CLIs normally
  do not. The SDK's built-in options for this are deprecated in favour of the
  server's own check, so the server does it itself.

## Consequences

- Replicas are interchangeable behind a plain Service; scale with an HPA.
- Server-initiated features (progress notifications, subscriptions) would need a
  session-aware transport. None of these tools needs one.
