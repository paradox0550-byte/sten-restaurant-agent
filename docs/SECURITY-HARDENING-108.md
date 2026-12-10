# Security hardening 1.0.8 — candidate

Migration 006 is NOT applied. Only neondb Dev is intended; database name alone cannot identify a branch. Verify branch, runtime role and approval before execution. Removes direct application grants including column grants; fails atomically on remaining effective privileges. Does not change PUBLIC, other roles, policies, or existing rows. SELECT/INSERT audit and SELECT membership must remain available. No automatic rollback grants: review prior ACL before any approved application.

Pool rollback failure now discards the connection. This does not establish trusted tenant provenance or prove live RLS. Strict NSA-03, actual runtime identity, document ACL persistence and live isolation remain open. SQL fixture is disposable PostgreSQL 18 only, not a Neon test. No production or deployment changes.
