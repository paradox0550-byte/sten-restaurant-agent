# DUMRAUF — YouGile server adapter

## Deployment configuration

Set these GitHub repository secrets before deploying the Neon function:

- `YOUGILE_API_KEY` — YouGile API v2 bearer key.
- `DUMRAUF_YOUGILE_APPROVAL_TOKEN` — a separate high-entropy secret used only by the trusted approval host to authorize the execute endpoint.

The existing `DUMRAUF_API_TOKEN` remains required for DUMRAUF API authentication. Do not send any secret in JSON bodies or expose it to the model.

The database migration `migrations/001_youGile_approval_ledger.sql` must be applied to the same Neon database before task preparation. It creates the tenant-scoped approval ledger and integration audit table. The migration is not automatically executed by the function deployment workflow.

## Routes

All routes require `Authorization: Bearer <DUMRAUF_API_TOKEN>`.

| Method | Route | Purpose |
|---|---|---|
| GET | `/v1/yougile/projects` | List YouGile projects |
| GET | `/v1/yougile/boards` | List boards |
| GET | `/v1/yougile/columns?boardId=...` | List columns for a board |
| GET | `/v1/yougile/users` | List users for assignment |
| POST | `/v1/yougile/tasks/prepare` | Persist a task draft and return a one-time approval reference |
| POST | `/v1/yougile/tasks/execute` | Create the approved task in YouGile |

### Prepare request

```json
{
  "projectId": "YouGile project ID",
  "boardId": "YouGile board ID",
  "columnId": "YouGile column ID",
  "title": "Task title",
  "description": "Expected result, owner role and acceptance criteria",
  "assigned": ["YouGile user ID"],
  "deadline": {
    "deadline": 1796256000000,
    "withTime": false
  }
}
```

The response contains `approvalId`, `fingerprint`, exact task data, destination and expiry. Display the exact draft to the user and obtain confirmation through a trusted host interaction.

### Execute request

The trusted host sends:

- `Authorization: Bearer <DUMRAUF_API_TOKEN>`
- `x-dumrauf-approval-token: <DUMRAUF_YOUGILE_APPROVAL_TOKEN>`

Body:

```json
{
  "approvalId": "approval id returned by prepare",
  "fingerprint": "fingerprint returned by prepare"
}
```

The approval token must never be available to the model or browser-visible client. The service consumes the approval once, verifies tenant, actor, fingerprint and expiry, writes an audit event, and sends the approval ID as YouGile's `idempotencyKey` to prevent duplicate creation on safe retries.

## Current boundary

The server adapter is implemented in `src/api/yougile-handler.js` and mounted by `src/api/handler.js`. This provides server routes, not yet a complete ChatGPT plugin user-confirmation flow. The execute route deliberately requires a separate trusted-host approval secret. A plugin cannot safely self-approve a task by returning a model-generated boolean.

After deployment, verify the migration, configure the two new secrets, deploy the Neon function, then test read-only project/board/column/user routes. Only then prepare and approve one clearly labelled test task.
