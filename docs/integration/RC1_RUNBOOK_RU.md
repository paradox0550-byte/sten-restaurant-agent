# DUMICH AI 1.0.8 — RC1 candidate
## Локальный запуск
Node 22; npm install --no-audit --no-fund; npm test; node frontend/preview-server.mjs.
Открыть http://127.0.0.1:4173/tasks. Обычный интерфейс требует Neon Auth; для полностью автономной проверки использовать браузерный тест с перехватом авторизации:
```sh
npm install --no-save --package-lock=false @playwright/test@1.51.1
npx playwright install chromium
npx playwright test tests/browser/graphite.spec.cjs --workers=1
```
Preview должен работать отдельно. Использовать только синтетические данные. Fixture bearer публичный, не является реальной авторизацией. Не публиковать preview.
## Приёмка
Факт 32%, план 27%, отклонение 5 п.п.; подтверждение документа; mock ALEX; точное подтверждение задачи; open → in_progress → done; аудит tenant; запрет повторного исполнения. CI без deploy. Успех требует фактического зелёного запуска для HEAD.
## Блокеры
- P0: Step 2B strict read-only probe не выполнен; фактическая роль Runtime, права и append-only аудит не подтверждены.
- P0: документальный ACL только reference adapters; реальные документы и хранилище не подключены.
- P0: Live OpenAI acceptance ранее вернул 503 quota; требуется подтверждённый funded provider и E2E.
- P0: approvals и задачи в памяти; нет durable idempotency/reconciliation при сбое после внешней операции.
- P1: browser CI и синтаксис должны пройти на HEAD; нет полной приёмки всех страниц.
- P1: npm install вместо npm ci; зафиксировать lockfile и проверить зависимости.
- P1: реальные Neon Auth, tenant membership и GUC trust требуют проверки; fixture auth не доказательство.
- P1: PR workflow создаёт Neon preview от Production; PR не открывать без отдельного согласования.
## План реальных адаптеров
1. Согласовать и выполнить строгий read-only probe Dev, подтвердить БД и роль.
2. Согласовать миграции и ACL отдельно; реализовать durable audit, approvals, reconciliation и проверяемые источники фактов.
3. Подключить документальные GET через Core JWT, проверить C1–C5; не передавать confidential/restricted в модель.
4. Подключить funded OpenAI через существующий Runtime; провести E2E с ограниченными инструментами.
5. YouGile: сначала read-only, затем отдельное разрешение на тестовую запись с идемпотентностью.
6. Graphite/Neon Auth live acceptance, затем ChatGPT plugin. Production только по отдельному разрешению.
Никаких изменений БД, Production, реального YouGile или секретов в RC1.
