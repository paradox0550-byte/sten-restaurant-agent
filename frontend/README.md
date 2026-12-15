# Dumich COO — рабочий кабинет DUMICH AI

Пользовательское имя заменяет историческое Graphite. Технические файлы, URL, storage keys и API сохраняются для совместимости.

## Локальная проверка
Node.js и npm, затем `npm install` и `node frontend/preview-server.mjs`.
Открыть http://127.0.0.1:4173/?fixture=1 для изолированного учебного интерфейса. Он не подключает рабочие данные и не отправляет сообщения.
Принятый Dev: https://app.dumrauf.online. Вход через существующую авторизацию; доступ к данным определяется ролями, объектами и интеграциями. Production не активирован этим изменением.

Стили: design-system/, frontend/styles.css, graphite-v2.css (legacy filename). Общая идентичность: frontend/product-identity.js.
