import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";
import { createDumraufApiHandler } from "../src/api/handler.js";

// Dedicated application connection only. Never fall back to the injected owner URL.
const databaseUrl = process.env.DUMRAUF_DATABASE_URL;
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
