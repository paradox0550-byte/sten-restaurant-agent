# Connection Manager / Integration Settings — Dev candidate

Graphite > profile > Подключения or navigation > Интеграции.

- One connection per provider per tenant. Owner/admin may save, replace key, test supported credentials, pause, resume, disconnect; other human roles may read status. Service tokens are denied.
- Secret storage is separate from application memory. AES-256-GCM, random nonce, tenant/provider authenticated data, no key in list/response/audit. DUMICH_CONNECTION_ENCRYPTION_KEY must be injected by the deployment secret manager as 64 hex characters (32 random bytes). Never commit its value. Version v1; master key rotation requires a separate controlled migration.
- Migration 008 is a candidate for Dev only; do not apply without confirmed branch/runtime identity and permission. Connection state and event insert are atomic, with optimistic revision checks and forced RLS. Disconnect clears stored ciphertext, but does not revoke the provider token externally.
- Telegram getMe and YouGile project-list probes use fixed HTTPS endpoints without redirects, time-limited, no external writes. Verification only proves the key responded, not complete sync permissions.
- iiko, Premium Bonus and ReMarked: credential registration only, until vendor-specific authentication and read-only probes are confirmed. iiko Server/custom hosts require a separately designed allowlist and SSRF controls.
- Existing legacy environment-based adapters and MCP approvals are unchanged. No scheduled synchronization or data import is activated by these settings. Before live rollout, migrate adapters to a tenant-scoped credential resolver, verify account/restaurant binding and ensure pause/disconnect controls apply to all jobs. No OAuth flows yet.
- Local fixture never submits real credentials. Production, live DB, deployed secrets and existing service configuration remain unchanged.

API: GET /v1/connections; POST /v1/connections/{provider}/{save,check,pause,resume,disconnect}. All mutation requests include current revision; save also accepts label and optional replacement credential. New connection revision is 0. No user-supplied tenant id or endpoint.
