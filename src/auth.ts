// OAuth 2.1 resource server: the MCP client brings an access token from the issuer;
// this server checks signature, issuer, audience (its own URL) and expiry, and reads the
// granted scopes. It never issues tokens and never sees user credentials.
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Config } from "./config.js";

export const SCOPES = {
  k8s: "platform:k8s.read",
  slo: "platform:slo.read",
  finops: "platform:finops.read",
} as const;

export type TokenVerifier = (token: string) => Promise<AuthInfo>;

export function tokenVerifier(config: Config, keys?: JWTVerifyGetKey): TokenVerifier {
  const jwks = keys ?? createRemoteJWKSet(new URL(config.auth.jwksUrl));
  return async (token) => {
    const { payload } = await jwtVerify(token, jwks, {
      issuer: config.auth.issuer,
      audience: config.resource,
      algorithms: config.auth.algorithms,
      requiredClaims: ["exp", "sub"],
    });
    const raw: unknown = payload.scope ?? payload.scp ?? "";
    const scopes = Array.isArray(raw)
      ? raw.filter((s): s is string => typeof s === "string")
      : typeof raw === "string"
        ? raw.split(" ").filter(Boolean)
        : [];
    const clientId = [payload.client_id, payload.azp, payload.sub].find((v): v is string => typeof v === "string") ?? "unknown";
    return { token, clientId, scopes, expiresAt: payload.exp, resource: new URL(config.resource), extra: { subject: payload.sub } };
  };
}
