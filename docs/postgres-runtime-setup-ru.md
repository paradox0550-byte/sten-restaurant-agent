# Подключение Neon к DUMRAUF API и runtime

## Состав

- `functions/dumrauf-api.mjs` — Neon Function host; создаёт общий PostgreSQL pool и подключает его к API handler.
- `src/api/handler.js` — HTTP-маршруты, bearer-аутентификация, вызов Intelligence Core и tenant-scoped память/аудит.
- `src/intelligence/engine.js` — существующий DUMRAUF Core, вызываемый маршрутом `POST /v1/core/analyze`.
- `src/runtime/postgres-*.js` — адаптеры постоянной памяти, аудита и одноразовых согласований для полного Runtime host.

## Переменные окружения Neon Function

Neon автоматически предоставляет `DATABASE_URL` для подключённой ветки Postgres. Дополнительно до развёртывания задайте в окружении функций:

- `DUMRAUF_API_TOKEN` — длинный случайный секрет для HTTP Bearer-аутентификации.
- `DUMRAUF_TENANT_ID` — серверный идентификатор организации, например `dumrauf-primary`.

Оба значения обязательны. Не передавайте tenant ID из тела запроса: API всегда берёт его из серверной конфигурации. Текущая версия — single-tenant deployment: один API token соответствует одному tenant. Для нескольких организаций потребуется отдельный проверенный issuer/механизм идентификации и серверное сопоставление пользователя с tenant.

Не помещайте секреты в Git, OpenAPI-файл, Project instructions или клиентский код. Не отправляйте токен в переписку. Установите его через поддерживаемое Neon управление секретами/переменными окружения.

## Подключение PostgreSQL

Neon Functions — долгоживущий Node.js runtime. Host использует `pg` Pool на уровне модуля и `attachDatabasePool` из `@neon/functions`, повторно используя небольшой pool между запросами. Это соответствует рекомендациям Neon Functions. Миграции применяются отдельно к нужной ветке Neon; обычный API-трафик использует предоставленный Neon `DATABASE_URL`.

## API

Все маршруты требуют `Authorization: Bearer <DUMRAUF_API_TOKEN>`.

- `GET /v1/health` — проверка API и соединения с базой.
- `POST /v1/core/analyze` — вызывает `buildExpertAnalysis` из DUMRAUF Core; результат и технические метаданные аудируются.
- `POST /v1/agent/run` — запускает существующий Runtime через OpenAI provider adapter; модель может самостоятельно вызвать разрешённый `memory.read`.
- `GET /v1/memory?namespace=...&key=...` — чтение памяти текущего tenant.
- `POST /v1/memory` — запись памяти текущего tenant.
- `GET /v1/audit?limit=...` — последние события аудита текущего tenant.

API ограничивает тело JSON-запроса 1 МБ, проверяет входные структуры и не принимает tenant ID от клиента. Ошибки 5xx не возвращают внутренние сообщения/SQL.

## Важная граница Runtime

Маршрут `POST /v1/agent/run` подключает OpenAI к существующему `createStenRuntime()` и постоянным PostgreSQL memory/audit/approval adapters. На этом этапе зарегистрирован только разрешённый для чтения инструмент `memory.read`; модель может сама выбрать его вызов. Запись памяти из модельного цикла и внешние действия намеренно не открыты: для них сначала нужен отдельный защищённый approval/resume workflow, привязанный к подтверждённому пользователю и tenant. `trace_id` связывает аудит одного запуска. Наличие маршрута само по себе не доказывает live-доступность провайдера — для этого требуется Dev smoke test с настоящим ключом.

## Проверки и ввод в эксплуатацию

1. Установить секреты `DUMRAUF_API_TOKEN` и `DUMRAUF_TENANT_ID` в Neon Functions environment.
2. Убедиться, что `DATABASE_URL` относится к целевой ветке Neon.
3. Применить `migrations/002_runtime_persistence.sql` к этой ветке.
4. Развернуть функцию командой Neon CLI из подготовленного окружения.
5. Вызвать `GET /v1/health` с Bearer-токеном.
6. Проверить чтение/запись тестового ключа, audit event и вызов `POST /v1/core/analyze`.
7. Проверить, что запрос без токена возвращает 401, а tenant ID из клиентского payload игнорируется.
8. Только после этого подставить реальный Function URL в `providers/chatgpt/actions.openapi.yaml` и подключить Actions в ChatGPT.

CI unit tests используют fake pool и не доказывают, что миграция применена или что реальная Neon Function развёрнута.
