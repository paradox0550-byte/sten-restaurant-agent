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
