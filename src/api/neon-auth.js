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
  if (!response.ok) throw Object.assign(new Error("Neon Auth JWKS request failed"), { code: "JWKS_FETCH_FAILED", stage: "jwks", httpStatus: response.status });
  const value = await response.json();
  if (!Array.isArray(value.keys)) throw Object.assign(new Error("Invalid Neon Auth JWKS"), { code: "JWKS_INVALID", stage: "jwks" });
  jwksCache.set(url, { value, expiresAt: Date.now() + 5 * 60 * 1000 });
  return value;
}

export async function verifyNeonAuthToken(token, env = process.env, oauth = null) {
  if (typeof token !== "string" || !token || token.length > 16_384) throw new Error("Missing access token");
  const jwksUrl = oauth ? new URL(oauth.issuer.replace(/\/+$/, "") + "/.well-known/jwks.json").href : env.NEON_AUTH_JWKS_URL;
  // Neon Managed Auth uses the origin (not the /neondb/auth path) as JWT iss.
  // Prefer branch-injected base URL; if the runtime omits it, derive the same
  // trusted origin from the configured JWKS endpoint before using legacy config.
  let issuer = "";
  if (oauth) {
    issuer = oauth.issuer;
    if (!oauth.audience || new URL(issuer).protocol !== "https:") throw new Error("Invalid OAuth resource configuration");
  } else if (env.NEON_AUTH_BASE_URL) {
    try { issuer = new URL(env.NEON_AUTH_BASE_URL).origin; }
    catch { throw Object.assign(new Error("Invalid Neon Auth base URL"), { code: "NEON_AUTH_BASE_URL_INVALID", stage: "configuration" }); }
  } else if (jwksUrl) {
    try { issuer = new URL(jwksUrl).origin; }
    catch { throw Object.assign(new Error("Invalid Neon Auth JWKS URL"), { code: "NEON_AUTH_JWKS_URL_INVALID", stage: "configuration" }); }
  } else {
    issuer = env.NEON_AUTH_ISSUER ?? "";
  }
  if (!jwksUrl || !issuer) throw new Error("Neon Auth issuer/JWKS are not configured");

  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Malformed JWT");
  const header = decodeSegment(parts[0]);
  const claims = decodeSegment(parts[1]);
  if (header.alg !== "EdDSA" || typeof header.kid !== "string") throw Object.assign(new Error("Unsupported JWT algorithm or missing kid"), { code: "JWT_ALGORITHM_OR_KID_INVALID", stage: "header" });
  if (claims.iss !== issuer) throw Object.assign(new Error("JWT issuer mismatch"), { code: "JWT_ISSUER_MISMATCH", stage: "claims" });
  if (typeof claims.sub !== "string" || !claims.sub) throw Object.assign(new Error("JWT subject is missing"), { code: "JWT_SUBJECT_MISSING", stage: "claims" });
  const expectedAudience = oauth ? oauth.audience : env.NEON_AUTH_AUDIENCE;
  if (expectedAudience && !(Array.isArray(claims.aud) ? claims.aud.includes(expectedAudience) : claims.aud === expectedAudience)) {
    throw Object.assign(new Error("JWT audience mismatch"), { code: "JWT_AUDIENCE_MISMATCH", stage: "claims" });
  }
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(claims.exp) || claims.exp <= now) throw Object.assign(new Error("Expired JWT"), { code: "JWT_EXPIRED", stage: "claims" });
  if (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) throw Object.assign(new Error("JWT not active"), { code: "JWT_NOT_ACTIVE", stage: "claims" });

  const jwks = await getJwks(jwksUrl);
  const jwk = jwks.keys.find(key => key.kid === header.kid && key.kty === "OKP" && key.crv === "Ed25519");
  if (!jwk) throw Object.assign(new Error("Signing key not found in JWKS"), { code: "JWT_SIGNING_KEY_NOT_FOUND", stage: "jwks", kid: header.kid });
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "Ed25519" }, false, ["verify"]);
  const signature = Buffer.from(parts[2], "base64url");
  const signed = new TextEncoder().encode(parts[0] + "." + parts[1]);
  const valid = await crypto.subtle.verify({ name: "Ed25519" }, key, signature, signed);
  if (!valid) throw Object.assign(new Error("Invalid JWT signature"), { code: "JWT_SIGNATURE_INVALID", stage: "signature" });
  return claims;
}

export async function resolveNeonAuthMembership({ pool, authUserId }) {
  if (!pool || typeof pool.connect !== "function" || typeof authUserId !== "string" || !authUserId) {
    throw new Error("A PostgreSQL pool and verified auth user id are required");
  }
  const client = await pool.connect();
  let releaseError;
  try {
    await client.query("BEGIN READ ONLY");
    await client.query("SELECT set_config('app.auth_user_id', $1, true)", [authUserId]);
    // The application runtime role is intentionally not granted access to
    // Neon Auth's private organization table. Membership authorization must
    // rely only on the app-owned mapping table.
    const result = await client.query(
      "SELECT tenant_id, role, NULL::text AS organization_name FROM public.dumrauf_auth_memberships WHERE auth_user_id = $1 AND status = 'active' LIMIT 1",
      [authUserId]
    );
    await client.query("COMMIT");
    return result.rows[0] ?? null;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch (rollbackError) { releaseError = rollbackError; }
    throw error;
  } finally {
    client.release(releaseError);
  }
}
