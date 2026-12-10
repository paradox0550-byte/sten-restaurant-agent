# Step 2A — контракт доступа к документам и аудита

**Статус:** CONTRACT_ONLY. Это определения контракта, не серверная реализация и не production migration.

## ACL и классификация

Каждое чтение требует одновременно: проверенной идентичности Core JWT с `aud=dumich-core`, активного членства в tenant, подходящего RBAC permission, членства в объекте (если применимо), достаточного допуска по классификации и активного явного grant **или** ограниченной Core allowlist-записи. Отсутствие ACL или классификации означает deny, не public.

Порядок классификаций строго задан: `public=0 < internal=1 < confidential=2 < restricted=3`. Сравниваются числовые ранги. Доступ разрешён только если ранг документа не выше ранга clearance субъекта и не выше classification_max grant/allowlist.

### Grant и Core allowlist

Обе модели ограничены tenant и principal (user/role/service), scope (tenant/object/document), permission (`document.list`/`document.read`) и classification ceiling. Обе поддерживают expires_at, revoked_at, created_by и audit_event_id. Allowlist принадлежит Core и является альтернативным источником разрешения, но не отменяет tenant membership, RBAC и classification clearance. Отсутствующая, просроченная или отозванная запись не даёт доступа.

## OpenAPI boundary

Только `GET /v1/documents` и `GET /v1/documents/{id}` используют `coreDocumentJwt` с обязательной аудиторией `dumich-core`. На этих двух маршрутах `DUMRAUF_API_TOKEN` запрещён. Security остальных маршрутов не меняется.

## Audit contract

Допустимые события: `document.list`, `document.read`, `document.access_denied`. Событие отказа обязательно для отказов доступа. Audit metadata — allowlist-only: route, request/correlation id, resource identifiers where safe, reason code, permission, classification label, HTTP status, redaction flag, source adapter. Запрещены тело документа, содержимое файлов, токены, секреты, storage_key, signed URL, значения персональных данных и финансовые значения.

Reason codes:
- `DOCUMENT_LIST_ALLOWED`
- `DOCUMENT_READ_ALLOWED`
- `DOCUMENT_ACCESS_DENIED`
- `DOCUMENT_NOT_FOUND_OR_NOT_ACCESSIBLE` — единый ответ 404 для cross-tenant, отсутствующего или недоступного документа; не раскрывает существование ресурса.
- `INVALID_CORE_TOKEN` / `INVALID_TOKEN_AUDIENCE` — отказ до доверия claims; tenant/actor не извлекаются из непроверенного токена.

Audit append-only boundary: application role получает только `SELECT, INSERT` на `audit_events` и `document_versions`; никаких `UPDATE`/`DELETE` grants. Проверка отказа UPDATE/DELETE — обязательный SQL-тест Step 2A. Это контракт привилегий для disposable CI schema; production RLS, triggers и rollout не входят в Step 2A.

## C1–C5 — определения приёмки

- **C1:** cross-tenant read → 404 + `DOCUMENT_NOT_FOUND_OR_NOT_ACCESSIBLE` + `document.access_denied`.
- **C2:** член объекта без grant/allowlist на confidential → 403 + `DOCUMENT_ACCESS_DENIED` + audit.
- **C3:** HR/personal metadata — redacted либо 403; значения не попадают в audit.
- **C4:** `DUMRAUF_API_TOKEN` на двух document GET routes → 401 + `INVALID_TOKEN_AUDIENCE`; невалидные claims не доверяются.
- **C5:** успешное чтение → 200 + success audit; `document_id` Core и adapter совпадает.

**Step 2B-TODO:** поведенческие интеграционные тесты C1–C5 против работающего Core resolver/API. Статические контрактные проверки Step 2A не считаются доказательством runtime-поведения и не блокируют этот контракт.
