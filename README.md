# Акцепт-2 — B2B Landing Page

Федеральный поставщик металлопроката. Сайт на Astro с двуязычностью RU/EN.

## Структура

- `/` — русская версия
- `/en/` — английская версия
- `/privacy` — политика конфиденциальности
- `/terms` — пользовательское соглашение

## Запуск

```bash
npm ci
npm run dev
```

## Деплой

Push в `main` → GitHub Actions автоматически деплоит на Pages. 
сайт https://acceptmetall.ru/

## Заявки с сайта

По умолчанию опубликован статический сайт с контактами: посетитель может
позвонить или самостоятельно написать на указанный email. Если
`PUBLIC_ORDER_FORMS_ENABLED` не задан или равен `false`, формы и их поля
не выводятся, запросы к API не выполняются. Сохранённый ранее
`PUBLIC_ORDER_API_URL` в этом режиме игнорируется; для публикации он не требуется.

Автоматический приём заявок требует отдельного Node24 API с постоянным
хранилищем, SMTP и антивирусом для вложений. GitHub Pages не может выполнять
этот обработчик. Настройка и порядок безопасного включения:
[docs/ORDER-SERVICE.md](docs/ORDER-SERVICE.md). Наличие кода сервера не означает,
что SMTP настроен или доставка писем проверена.

```sh
npm ci
npm test
ASTRO_TELEMETRY_DISABLED=1 npm run build
npm audit --audit-level=low
```

Обычная сборка проверяется в Chromium без форм:

```sh
node tests/forms-disabled-smoke.mjs
node tests/layout-smoke.mjs
```

Отдельная проверка рабочих форм использует локальные имитаторы. Перед этими
сборками сохраните текущие копии отслеживаемых файлов `.astro/settings.json`
и `.astro/types.d.ts`, включая локальные изменения, и восстановите после проверок.

```sh
(
  unset PUBLIC_ORDER_API_URL
  PUBLIC_ORDER_FORMS_ENABLED=true ASTRO_TELEMETRY_DISABLED=1 npm run build
)
node tests/browser-smoke.mjs
PUBLIC_ORDER_FORMS_ENABLED=false ASTRO_TELEMETRY_DISABLED=1 npm run build
node tests/forms-disabled-smoke.mjs
node tests/layout-smoke.mjs
```

Нужны Playwright и Chromium (в облачной среде установлены). Проверки используют
локальные серверы и тестовые данные; реальные письма не отправляются.
`layout-smoke.mjs` проверяет все шесть страниц RU/EN на ширинах от 360 до 1568 px,
ссылки, мобильное меню и CSP. Для сохранения скриншотов задайте
`SCREENSHOT_DIR` вне репозитория.

Сервер запускается из корня с защищёнными переменными окружения:
`node --env-file=/etc/acceptmetall/orders.env server/index.mjs`.
После размещения обработчика и проверки настоящего письма задайте две GitHub
repository variables: `PUBLIC_ORDER_API_URL` — полный HTTPS адрес обработчика
`/api/orders` без секретов, и `PUBLIC_ORDER_FORMS_ENABLED=true`. Затем заново
запустите workflow публикации. При включённых формах отсутствующий или неверный
адрес API блокирует CI. Чтобы снова публиковать только контакты, задайте
`PUBLIC_ORDER_FORMS_ENABLED=false` и пересоберите сайт.
