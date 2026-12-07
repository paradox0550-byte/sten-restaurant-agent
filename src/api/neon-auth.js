/**
 * Verify Neon Auth access tokens and resolve the server-owned tenant membership.
 * Only signed EdDSA JWTs issued by the configured Neon Auth issuer are accepted.
 */
const jwksCache = new Map();

function decodeSegment(value) {
  return JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
}

async function getJwks(url) {
  const cached = jwksCache.get(url);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const response = await fetch(url, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("Neon Auth JWKS request failed");
  const value = await response.json();
  if (!Array.isArray(value.keys)) throw new Error("Invalid Neon Auth JWKS");
  jwksCache.set(url, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}

export async function verifyNeonAuthToken(token, env = process.env) {
  if (typeof token !== "string" || !token || token.length > 16_384) throw new Error("Missing access token");
  const jwksUrl = env.NEON_AUTH_JWKS_URL;
  // Neon Managed Auth JWTs use the auth service origin as iss, not the
  // full /neondb/auth endpoint path. Prefer the injected base URL; derive
  // the same origin from the JWKS URL when only that variable is available.
  const issuer = env.NEON_AUTH_BASE_URL
    ? new URL(env.NEON_AUTH_BASE_URL).origin
    : jwksUrl
      ? new URL(jwksUrl).origin
      : env.NEON_AUTH_ISSUER;
  if (!jwksUrl || !issuer) throw new Error("Neon Auth issuer/JWKS are not configured");

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const header = decodeSegment(parts[0]);
  const claims = decodeSegment(parts[1]);
  if (header.alg !== "EdDSA" || typeof header.kid !== "string") throw new Error("Unsupported JWT algorithm");
  // Neon Managed Auth's JWT audience is not guaranteed to equal the issuer.
  // Validate it only when the deployment explicitly configures an audience.
  const expectedAudience = env.NEON_AUTH_AUDIENCE;
  const audience = claims.aud;
  const audienceMatches = !expectedAudience
    || audience === expectedAudience
    || (Array.isArray(audience) && audience.includes(expectedAudience));
  if (claims.iss !== issuer || !audienceMatches || typeof claims.sub !== "string" || !claims.sub) {
    throw new Error("Invalid JWT issuer, audience, or subject");
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(claims.exp) || claims.exp <= now) throw new Error("Expired JWT");
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) throw new Error("JWT not active");

  const jwks = await getJwks(jwksUrl);
  const jwk = jwks.keys.find(key => key.kid === header.kid && key.kty === "OKP" && key.crv === "Ed25519");
  if (!jwk) throw new Error("Signing key not found");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
  const signature = Buffer.from(parts[2], "base64url");
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const valid = await crypto.subtle.verify({ name: "Ed25519" }, key, signature, signed);
  if (!valid) throw new Error("Invalid JWT signature");
  return claims;
}

export async function resolveNeonAuthMembership({ pool, authUserId }) {
  if (!pool || typeof pool.connect !== "function" || typeof authUserId !== "string" || !authUserId) {
    throw new Error("A PostgreSQL pool and verified auth user id are required");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.auth_user_id', $1, true)", [authUserId]);
    const result = await client.query(
      "SELECT m.tenant_id, m.role, o.name AS organization_name FROM public.dumrauf_auth_memberships m LEFT JOIN neon_auth.organization o ON o.id::text = m.tenant_id WHERE m.auth_user_id = $1 AND m.status = 'active' LIMIT 1",
      [authUserId]
    );
    await client.query("COMMIT");
    return result.rows[0] ?? null;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch {}
    throw error;
  } finally {
    client.release();
  }
}
