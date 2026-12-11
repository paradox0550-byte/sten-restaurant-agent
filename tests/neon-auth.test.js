import test from "node:test";
import assert from "node:assert/strict";
import { verifyNeonAuthToken } from "../src/api/neon-auth.js";

const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const token = issuer => [
  encode({ alg: "EdDSA", kid: "test-key" }),
  encode({ iss: issuer, sub: "user-1", exp: Math.floor(Date.now() / 1000) + 300 }),
  "signature"
].join(".");

test("derives Neon Auth issuer from managed JWKS origin when base URL is absent", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  try {
    await assert.rejects(
      verifyNeonAuthToken(token("https://managed-auth.example"), {
        NEON_AUTH_JWKS_URL: "https://managed-auth.example/neondb/auth/jwks",
        NEON_AUTH_ISSUER: "https://stale-issuer.example"
      }),
      error => error.code === "JWKS_FETCH_FAILED"
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("prefers origin of Neon Auth base URL over stale issuer and JWKS host", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503 });
  try {
    await assert.rejects(
      verifyNeonAuthToken(token("https://managed-auth.example"), {
        NEON_AUTH_BASE_URL: "https://managed-auth.example/neondb/auth",
        NEON_AUTH_JWKS_URL: "https://managed-auth.example/neondb/auth/jwks",
        NEON_AUTH_ISSUER: "https://stale-issuer.example"
      }),
      error => error.code === "JWKS_FETCH_FAILED"
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("MCP OAuth accepts only the configured issuer and resource audience", async () => {
  const issuer = "https://oauth-auth.example/neondb/auth";
  const audience = "https://api.example/mcp";
  const oauth = { issuer, audience };
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "oauth-key" };
  const makeToken = async (overrides = {}) => {
    const head = encode({ alg: "EdDSA", kid: "oauth-key" });
    const body = encode({ iss: issuer, sub: "user-1", aud: audience, exp: Math.floor(Date.now()/1000)+300, ...overrides });
    const input = head + "." + body;
    const signature = await crypto.subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(input));
    return input + "." + Buffer.from(signature).toString("base64url");
  };
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(url, issuer + "/.well-known/jwks.json");
    return new Response(JSON.stringify({keys:[jwk]}), {status:200});
  };
  try {
    assert.equal((await verifyNeonAuthToken(await makeToken(), {}, oauth)).sub,"user-1");
    assert.equal((await verifyNeonAuthToken(await makeToken({aud:[audience]}), {}, oauth)).sub,"user-1");
    await assert.rejects(verifyNeonAuthToken(await makeToken({aud:"dumich-core"}), {}, oauth), error=>error.code==="JWT_AUDIENCE_MISMATCH");
    await assert.rejects(verifyNeonAuthToken(await makeToken({aud:undefined}), {}, oauth), error=>error.code==="JWT_AUDIENCE_MISMATCH");
    await assert.rejects(verifyNeonAuthToken(await makeToken({iss:"https://other.example/neondb/auth"}), {}, oauth), error=>error.code==="JWT_ISSUER_MISMATCH");
    await assert.rejects(verifyNeonAuthToken(await makeToken({iss:new URL(issuer).origin}), {}, oauth), error=>error.code==="JWT_ISSUER_MISMATCH");
    await assert.rejects(verifyNeonAuthToken(await makeToken({exp:1}), {}, oauth), error=>error.code==="JWT_EXPIRED");
    const jwt = await makeToken();
    const [header, payload, signature] = jwt.split(".");
    const invalid = header+"."+payload+"."+Buffer.from(new Uint8Array(64)).toString("base64url");
    await assert.rejects(verifyNeonAuthToken(invalid, {}, oauth), error=>error.code==="JWT_SIGNATURE_INVALID");
  } finally { globalThis.fetch = oldFetch; }
});
