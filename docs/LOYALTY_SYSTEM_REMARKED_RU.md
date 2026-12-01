# Система лояльности — ReMarked adapter

## Назначение
В DUMRAUF модуль называется **«Система лояльности»**. Он отделяет чтение CRM/лояльности от любых команд, меняющих состояние ReMarked.

## Подтверждённые read-контракты
- Loyalty API v2: `POST /loyalty/guest/get` — поиск гостя ровно по одному из `id`, `phone`, `card`. POST здесь является методом чтения.
- Loyalty API v2: `POST /loyalty/certificate/get` — поиск сертификата по одному критерию (`id`, `token` или `code`).
- CashBox: `GET /cashbox/config/load` — отдельный токен CashboxConfig.
- EventBookingV2: `GET /periodEvents`, `GET /event`, `GET /eventState`, `GET /rooms`; токен EventBookingAPI привязан к точке.
- App Events API `POST /app-events/save` — это входящая запись телеметрии в ReMarked из мобильного приложения, а не API чтения событий. Реализован только в изолированном write gateway.

## Изолированный write-контур
Потенциально изменяющие состояние операции Loyalty API вынесены в `ReMarkedWriteGateway`: транзакции make/update, confirm, rollback и синхронизация справочников. App Events также отделён как запись событий приложения. По умолчанию gateway выключен. Для каждого вызова одновременно нужны:
1. явное включение deployment-флага;
2. отдельное одобрение человека для конкретной операции;
3. указание одобрившего, причины и срока действия approval;
4. операция из allowlist.

Это не означает, что production-запись разрешена: тесты проверяют блокировку по умолчанию и запрет без действующего approval. Включать write-флаг и выдавать production-токены пока не следует.

## Что намеренно не реализовано
- Историческая выгрузка чеков и полная история визитов: в переданных OpenAPI-контрактах нет подтверждённого endpoint для этого.
- RFM/LTV и история бонусных операций как готовые API-ресурсы: не подтверждены спецификацией.
- Поля query для EventBookingV2 не закреплены здесь как доменная схема; адаптер принимает скалярные query-параметры, не выдумывая payload.
- MCP transport пока отдельный следующий адаптер; endpoint и read-only режим описаны в design note, но полные tool schemas/auth handshake в OpenAPI uploads отсутствовали.

## Конфигурация
Передавать токены только через secret manager / environment injection:
- `REMARKED_LOYALTY_TOKEN`
- `REMARKED_CASHBOX_TOKEN`
- `REMARKED_EVENT_TOKEN`
- `REMARKED_APP_EVENTS_TOKEN`

Не логировать токены, телефоны и полные ответы гостя. Один токен — одна точка, где это предусмотрено спецификацией.
