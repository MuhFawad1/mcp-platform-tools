# ADR 0002: An OAuth 2.1 resource server, as the MCP authorization spec describes

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The MCP authorization spec makes a remote server an OAuth 2.1 resource server. Clients
get access tokens from the organisation's authorization server; the MCP server
validates them. Shared API keys would mean no per-agent identity, no expiry and no
scopes.

## Decision

- Tokens are JWTs, verified with `jose` against the issuer's JWKS. The checks are
  signature, issuer, expiry and **audience**: the token must have been issued for this
  server's URL (RFC 8707 resource indicators). A token minted for another service is
  rejected, so tokens cannot be replayed across servers.
- Scopes come from `scope` (space-separated) or `scp` (array). The principal is the
  token's subject, and the client is `client_id` or `azp`.
- `/.well-known/oauth-protected-resource` publishes the resource, its authorization
  server and the supported scopes (RFC 9728). A 401 carries
  `WWW-Authenticate: Bearer resource_metadata="..."`, so clients can discover where to
  get a token.
- **No token passthrough.** The server calls Prometheus and Kubernetes with its own
  identity, a service account with get-only RBAC (ADR 0003), never with the caller's
  token.

## Consequences

- Any OIDC provider that issues JWT access tokens with an audience works: Entra ID,
  Okta, Keycloak, Cognito. The server never sees a user's credentials.
- Tests sign tokens with a generated key and check the rejections: wrong audience,
  wrong issuer, expired, malformed.
- Key rotation needs a new `kid`. The server caches the JWKS, and the local end-to-end
  run showed it refusing a token signed by a different key under a cached `kid`.
