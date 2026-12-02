# Подключение PostgreSQL к runtime DUMRAUF

## Что уже готово
- Миграция `migrations/002_runtime_persistence.sql` создаёт таблицы памяти, аудита и одноразовых одобрений.
- `PostgresTenantMemory`, `PostgresAuditSink` и `PostgresApprovalStore` реализуют адаптеры.
- `createPostgresStenRuntime` связывает эти адаптеры с runtime.

## Как host запускает runtime
Production host должен:
1. Получить `DATABASE_URL` из секретного хранилища окружения (не из Git).
2. Создать PostgreSQL pool с TLS и connection pooling, используя поддерживаемый PostgreSQL-драйвер.
3. Передать pool в `createPostgresStenRuntime({ providers, tools, pool })`.
4. Закрывать pool при остановке процесса.

Пример интеграции хоста (драйвер и HTTP-сервер выбираются на уровне развёртывания):

```js
import pg from "pg";
import { createPostgresStenRuntime } from "./src/runtime/index.js";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: true },
  max: 5
});

const runtime = createPostgresStenRuntime({ providers, tools, pool });
```

Не добавляйте `DATABASE_URL` в исходники, публичные логи, коммиты или клиентский код.

## Важная граница
Этот пакет остаётся библиотекой runtime. В репозитории пока нет production HTTP API/host, который создаёт providers/tools, аутентифицирует пользователей и вызывает runtime. Поэтому добавление factory не означает, что текущий ChatGPT Project или плагин уже пишет данные в Neon. Сначала нужно развернуть доверенный серверный host, настроить его секреты и проверить соединение в закрытом окружении.

Перед запуском примените миграцию к нужной ветке Neon. Для локальных тестов используется fake pool; они не подключаются к реальной базе.
