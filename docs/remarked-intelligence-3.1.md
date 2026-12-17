# ReMarked Intelligence 3.1 — Dev acceptance runbook

## Storage
Migration 063 preserves the authorization revision, and uses the independent
history_revision generation for history functions. Point changes and credential
replacement create separate generations. No existing generation is automatically
merged; schedule, pause/resume and connection checks keep the generation.
The migration creates restricted logical backups of the two historical tables
inside the existing database. Both legacy tables are preserved. No production
commands or new cloud resources are required.

Before approving a link to a previous generation, the owner must verify the
organization, object, connection, point, matching successful snapshots, exclusive
schedule-only change events, and exact overlap across pseudonymized receipt IDs,
guest IDs, dates and amounts. Verify the current covered days are a subset of
the earlier generation and there are no missing/mismatching overlapping rows in
either direction. Do not copy or merge unproven rows. Perform the narrowly
scoped pointer change in a transaction using the current revision as a
compare-and-set guard. Keep both generations and the backup. No live restaurant
IDs, metrics or credentials are recorded in this repository.

## Import
POST /v1/integrations/connections/:connectionId/remarked/history-step
with start, end, revision and mode (load, repair, refresh). Maximum 365 closed
calendar days; each load/repair request fills one missing seven-day window.
Refresh re-fetches the last selected closed day. History progress survives
request failure because each verified window is committed. A scheduled claim
continues the current rolling window and configured older backlog. A direct
closed-period report saves completed bounded windows when history is enabled.
Do not request today in a persisted report. Data coverage is not inferred from
receipt counts; a successfully fetched empty date counts as covered.

## Acceptance
- Unit and disposable SQL fixture tests; compare current revision guard and
  independent generation across schedule, point and credential changes.
- Browser tests at 375, 820 and 1440 widths; authenticated live mobile test is
  separate. The seven tabs retain Premium Bonus and local import features.
- Compare the authenticated website report and existing MCP historic tool for
  the same restaurant and dates. Only declare live acceptance after every
  requested day is saved and totals agree with the private provider report.
- Check zero duplicate IDs, verify repeated load, and inspect gaps.
- No automatic messaging; ALEX receives aggregate data only in a user-reviewed
  draft. No campaign ROI or predicted lifetime value is inferred.

## Rollback
Use rollback-063-remarked-history.sql only after isolating the Dev scheduler and
restoring the preceding reviewed API/site release. The script restores the
legacy history reader, writer and coverage semantics and disables the generation
triggers; it does not delete backups or newer data. Verify the original
revision-scoped reads and count all generations; never overwrite newer
operational data by restoring the entire database. Keep backup tables restricted
to database administration. The live rollback is not required for normal release
and must not be executed against Production.

## Worker-owned pseudonymization key
Migration 064 adds a scoped, RLS-protected queue. Where the API lacks the existing
history key, the request is queued instead of generating another key. Only the
existing autonomous worker, using its current provider credentials and an active
scheduler claim, can consume it. A verified enabled schedule is required; job
progress is derived from committed history. The accepted publication refreshes
the existing worker source and preserves its secrets and configuration. It does
not copy the key to the API or modify it. The prior rollback disables queue triggers
and retains queued records for review; do not run the new API against a reverted schema.
