import { Pool } from "pg";
import { attachDatabasePool } from "@neon/functions";
import { createDumraufApiHandler } from "../src/api/handler.js";
import knowledgeCore from "../dist/knowledge-core.mjs";
import { createMcpOAuthResource } from "../src/api/mcp-oauth-resource.js";
import {handleGatewayBackend} from "../src/api/mcp-compatibility-gateway.js";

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

const apiHandler = createDumraufApiHandler({ pool, knowledgeCore });

const oauth = createMcpOAuthResource();
async function handler(request) {
  const internal = await handleGatewayBackend({request,pool,env:process.env});
  if (internal) return internal;
  const discovery = oauth?.discovery(request);
  if (discovery) return discovery;
  const response = await apiHandler(request);
  return oauth ? oauth.challenge(request, response) : response;
}

export default handler;
