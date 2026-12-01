# YouGile Connector — integration foundation

## Purpose
Connect DUMRAUF to an existing YouGile company without imposing a fixed list of establishments or creating a project structure on the user's behalf. This is a provider-neutral connector library, not a deployed service.

## Operating rules
1. No hard-coded establishment names or IDs. Projects are discovered from the connected YouGile company.
2. No automatic project, board or column creation.
3. Before task creation, the operator explicitly selects an existing project, board and column. The connector never guesses the destination.
4. A task remains a draft until a human approves its exact destination and payload. The approval fingerprint must match and include an authenticated actor ID.
5. API keys are injected server-side. Never store them in source control, chat, project instructions or client-side code.
6. This change performs no live requests and creates no real YouGile resources.

## Implemented surface
- Client: list projects, boards, columns, users and tasks; get one task; create a task.
- Task router: prepare a draft with an explicit destination; execute only after exact approval.
- Pagination uses limit/offset and a page safety ceiling.
- API errors retain HTTP status and response details.

## API contract
YouGile REST API v2.0 uses bearer-token authentication and /api-v2 resources. Its documentation lists project, board, column, task, user and webhook resources. The documented company rate limit is 50 requests per minute, and API permissions follow the key owner's access. Configure the instance base URL from the target YouGile environment.

## Not included
Production secret storage, authenticated host identity, durable single-use approval ledger, persistent project mapping, webhook receiver/queue, rate-limit scheduler, deployment, monitoring, automatic assignment, and project/board/column creation. These must be added by the host before production use.

## Validation
Run: node --test tests/yougile-connector.test.js
