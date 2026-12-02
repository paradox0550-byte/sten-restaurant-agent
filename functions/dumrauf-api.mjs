import { neon } from "@neondatabase/serverless";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

function authorized(request) {
  const expected = process.env.DUMRAUF_API_TOKEN;
  const supplied = request.headers.get("authorization") ?? "";
  return Boolean(expected && supplied === `Bearer ${expected}`);
}

function validId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,127}$/.test(value);
}

export default async function handler(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "allow": "GET, POST, OPTIONS" } });
  }
  if (!authorized(request)) return json({ error: "unauthorized" }, 401);
  if (!process.env.DATABASE_URL) return json({ error: "database_not_configured" }, 503);

  const sql = neon(process.env.DATABASE_URL);
  const url = new URL(request.url);

  try {
    if (request.method === "GET" && url.pathname.endsWith("/health")) {
      const rows = await sql`SELECT current_database() AS database, current_timestamp AS checked_at`;
      return json({ status: "ok", service: "dumrauf-api", database: rows[0].database, checkedAt: rows[0].checked_at });
    }

    if (request.method === "GET" && url.pathname.endsWith("/memory")) {
      const tenantId = url.searchParams.get("tenantId");
      const namespace = url.searchParams.get("namespace");
      const key = url.searchParams.get("key");
      if (!validId(tenantId) || !namespace || !key) return json({ error: "invalid_memory_query" }, 400);
      const rows = await sql`SELECT value FROM dumrauf_tenant_memory WHERE tenant_id = ${tenantId} AND namespace = ${namespace} AND memory_key = ${key}`;
      return json(rows.length ? { status: "found", value: rows[0].value } : { status: "not_found", value: null });
    }

    if (request.method === "POST" && url.pathname.endsWith("/memory")) {
      const body = await request.json();
      const { tenantId, namespace, key, value } = body ?? {};
      if (!validId(tenantId) || typeof namespace !== "string" || !namespace || typeof key !== "string" || !key || value === undefined) {
        return json({ error: "invalid_memory_payload" }, 400);
      }
      await sql`INSERT INTO dumrauf_tenant_memory (tenant_id, namespace, memory_key, value)
        VALUES (${tenantId}, ${namespace}, ${key}, ${JSON.stringify(value)}::jsonb)
        ON CONFLICT (tenant_id, namespace, memory_key)
        DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`;
      await sql`INSERT INTO dumrauf_runtime_audit (tenant_id, event_type, occurred_at, outcome, metadata)
        VALUES (${tenantId}, 'memory.write', NOW(), 'success', ${JSON.stringify({ namespace, key })}::jsonb)`;
      return json({ status: "stored" }, 201);
    }

    if (request.method === "GET" && url.pathname.endsWith("/audit")) {
      const tenantId = url.searchParams.get("tenantId");
      if (!validId(tenantId)) return json({ error: "invalid_tenant_id" }, 400);
      const rows = await sql`SELECT event_id, event_type, occurred_at, actor_id, outcome, metadata
        FROM dumrauf_runtime_audit WHERE tenant_id = ${tenantId}
        ORDER BY occurred_at DESC, event_id DESC LIMIT 100`;
      return json({ events: rows });
    }

    return json({ error: "not_found" }, 404);
  } catch {
    return json({ error: "internal_error" }, 500);
  }
}
