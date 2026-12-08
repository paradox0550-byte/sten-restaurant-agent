import { createStenRuntime } from "./runtime.js";
import { PostgresTenantMemory } from "./postgres-memory.js";
import { PostgresAuditSink } from "./postgres-audit.js";
import { PostgresApprovalStore } from "./postgres-approval-store.js";

/**
 * Creates the DUMRAUF runtime with durable PostgreSQL adapters.
 * The host owns the pool lifecycle and must pass a TLS-enabled pool
 * configured from its secret DATABASE_URL.
 */
export function createPostgresStenRuntime({ providers, tools, pool, audit, clock } = {}) {
  if (!pool || typeof pool.query !== "function") {
    throw new TypeError("A PostgreSQL-compatible pool is required");
  }
  return createStenRuntime({
    providers,
    tools,
    memory: new PostgresTenantMemory({ pool }),
    audit: audit ?? new PostgresAuditSink({ pool }),
    approvalStore: new PostgresApprovalStore({ pool }),
    ...(clock ? { clock } : {})
  });
}
