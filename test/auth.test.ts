import { describe, expect, it } from "vitest";
import { tokenVerifier } from "../src/auth.js";
import { config, keys } from "./helpers.js";

describe("access tokens", async () => {
  const { jwks, sign } = await keys();
  const verify = tokenVerifier(config, jwks);

  it("accepts a token for this resource and reads its scopes", async () => {
    const info = await verify(await sign({ sub: "agent-1", client_id: "sre-copilot", scope: "platform:k8s.read platform:slo.read" }));
    expect(info.clientId).toBe("sre-copilot");
    expect(info.scopes).toEqual(["platform:k8s.read", "platform:slo.read"]);
    expect(info.extra?.subject).toBe("agent-1");
  });

  it("accepts scopes as an array claim (scp)", async () => {
    expect((await verify(await sign({ scp: ["platform:finops.read"] }))).scopes).toEqual(["platform:finops.read"]);
  });

  it("rejects a token issued for another resource (no token passthrough)", async () => {
    await expect(verify(await sign({ scope: "platform:k8s.read" }, { aud: "https://other.example/mcp" }))).rejects.toThrow();
  });

  it("rejects another issuer and expired tokens", async () => {
    await expect(verify(await sign({}, { iss: "https://evil.example/" }))).rejects.toThrow();
    await expect(verify(await sign({}, { exp: "-1m" }))).rejects.toThrow();
  });
});
