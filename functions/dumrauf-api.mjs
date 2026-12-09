import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";
import { createDumraufApiHandler } from "../src/api/handler.js";

// Deployment bundle marker: keep the current src/api and src/runtime dependency graph in sync.
// A dedicated least-privilege app connection takes precedence over Neon's
// auto-injected owner DATABASE_URL. Keep DATABASE_URL as a compatibility
// fallback until the dev runtime secret is configured.
const databaseUrl = process.env.DUMRAUF_DATABASE_URL || process.env.DATABASE_URL;
const pool = databaseUrl
  ? new Pool({ connectionString: databaseUrl, max: 5 })
  : null;

if (pool) {
  attachDatabasePool(pool);
  pool.on("error", (error) => {
    // Do not log connection strings, credentials, or query parameters.
    console.error("DUMRAUF PostgreSQL pool error:", error?.code ?? "unknown");
  });
}

const handler = createDumraufApiHandler({ pool });

export default handler;
