import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";
import { createDumraufApiHandler } from "../src/api/handler.js";

const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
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
