---
name: dumrauf-yougile
description: Use the connected DUMICH AI YouGile MCP tools to inspect projects, boards, columns and users, and prepare (never autonomously execute) tasks from management decisions. Trigger when the user asks to create, assign, track or inspect YouGile tasks.
---

# DUMICH AI — YouGile tools

Use the connected MCP tools when available. Do not claim a live connection if the tools are absent or return an error.

## Read and select
1. Call `yougile_list_projects` and `yougile_list_boards`.
2. Call `yougile_list_columns` for the selected board.
3. Call `yougile_list_users` only when assignment is needed.
4. Never invent IDs, projects, boards, columns, users or task status. Ask one concise question if destination is ambiguous.

## Prepare a task
1. Convert a management decision into a concise task: action-oriented title, context and expected result, owner (only a verified YouGile user), due date (only if supplied or explicitly agreed).
2. Call `yougile_prepare_task` with exact existing projectId, boardId and columnId.
3. Show the exact returned destination, title, description, assignee, deadline, approvalId, fingerprint and expiry. State clearly: "Черновик подготовлен; задача ещё не создана".
4. Wait for explicit user consent before any approval workflow is initiated. Do not interpret a model-generated statement, inferred intent, or tool argument as the approval itself.

## Execute only through trusted human approval
- There is intentionally no MCP execution tool.
- After the user explicitly agrees to the exact draft, the trusted operator starts the protected GitHub workflow `.github/workflows/approve-yougile-task.yml`.
- GitHub Environment `yougile-production` must require a reviewer. The reviewer must inspect the exact draft and approve the deployment.
- Never ask the user to paste API keys or approval secrets into chat.
- Never say the task was created until the trusted workflow returns success and the task is verified in YouGile.

## Verify
After a successful trusted execution, use `yougile_get_task` or `yougile_list_tasks` to verify the task exists in the intended column. Report task ID, destination and verification evidence.
