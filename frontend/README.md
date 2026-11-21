# etheyl frontend

SvelteKit 3 / Svelte 5, TypeScript and pnpm. The Russian landing at `/` follows
[the landing brief](../docs/landing-brief.md). Fonts and demonstration artwork
are served locally; artwork generation prompts are in
[landing-artwork.json](../docs/landing-artwork.json).

## Development

```sh
pnpm install
pnpm dev --host 127.0.0.1
```

Browser API calls use `/api/v1` on the same origin with cookies. The Vite dev
and preview servers proxy `/api` to `http://127.0.0.1:8081`; override that target
with `API_PROXY_TARGET` (see `.env.example`). Configure the backend's
`APP_ORIGIN` to the exact frontend URL, including protocol, hostname and port.
The proxy preserves the browser's Origin; it does not bypass backend validation.
In production, the existing Caddy configuration routes `/api` directly to Go.

Unsafe requests first obtain a fresh CSRF token and HttpOnly cookie from
`GET /api/v1/auth/csrf`, then submit JSON with `X-CSRF-Token`. Passwords are
neither trimmed nor normalized. Form values and auth tokens are never persisted
to browser storage or logged. Verification and password-reset pages read the
backend email's `#token=…` fragment and immediately remove it from the URL.
Verification previews the address and requires an explicit confirmation before
consuming the token.

## Docker

Build from the repository root, matching the existing Compose configuration:

```sh
docker build -f frontend/Dockerfile -t etheyl-frontend .
docker run --rm -p 127.0.0.1:3000:3000 -e ORIGIN=http://localhost:3000 etheyl-frontend
```

The image runs the SvelteKit Node server as a non-root user on port 3000 and
provides `/health` for the Compose health check. Set `ORIGIN` to the exact public
frontend URL when deploying behind a reverse proxy. Route `/api` to the backend
on that same origin; `API_PROXY_TARGET` applies only to Vite dev and preview.

## Routes

- `/`: landing, registration, check-email state and resend.
- `/login`: login and successful session confirmation.
- `/auth/verify`, `/auth/resend`: email verification and replacement links.
- `/auth/forgot`, `/auth/reset`: password recovery and reset.
- `/authors`: public author search and pagination, with empty/error states.
- `/authors/[nickname]`: public profile details.

## Раздел «Читатель»

Все маршруты проверяют сессию перед загрузкой закрытых данных. Вход через
`/login?next=…` возвращает на исходный маршрут вместе с параметрами. При 401
сессия перепроверяется, а пользователь возвращается ко входу.

- `/feed` показывает заголовки, тизеры и доступ к постам. Следующая страница
  загружается по курсору при прокрутке или по кнопке. Имена уровней подгружаются
  из публичных профилей видимых авторов, максимум три запроса одновременно.
  Архивный уровень отображается как «Закрытый уровень».
- `/subscriptions` показывает оплаченный доступ, автопродление, его отмену и
  причину остановки, истечение периода и запланированный переход. Смена уровня
  доступна для оплаченной подписки с автопродлением и вступает в силу со
  следующего оплаченного периода. Отмена сохраняет оплаченный доступ. Когда
  `paymentsEnabled` выключен, интерфейс блокирует все три действия. API
  разрешает отмену и в этом режиме.
- `/payments` показывает историю тестовых платежей таблицей на широких экранах и
  карточками на узких. История и подписки увеличивают offset на размер ответа
  сервера, удаляют дубли по ID и прекращают подгрузку после 100000. Списки
  сохраняют загруженные записи при ошибке следующей страницы. При 429 кнопка
  повтора доступна по истечении `Retry-After`.
- `/payments/:id` показывает сумму, период и статус платежа. ЮKassa возвращает на
  `APP_ORIGIN/account/payments/<id>`. Go формирует адрес с внутренним ID
  платежа, а SvelteKit передаёт тот же параметр на `/payments/<id>`. Старые
  ссылки на ленту, подписки и историю также перенаправляются. Для платежей в
  очереди и в ожидании опрос начинается с интервала 2 секунды и увеличивает его
  до 5 секунд. Через минуту интервал составляет 10 секунд. Через 10 минут
  доступна ручная проверка. При скрытии вкладки опрос приостанавливается. После
  подтверждения оплаты сбрасываются данные сессии для раздела и обновляются
  загрузчики SvelteKit. Лента, подписки, профиль и пост заново запрашивают
  данные при открытии.
- `/authors/:nickname/subscribe?tier=…` открывает ту же модалку, что на странице
  автора. Она показывает фиксированную цену за календарный месяц и отправляет
  явное согласие на автопродление, выключенное по умолчанию. Недоступный
  предвыбор очищается. Минимальная сумма в API составляет 100 копеек, поэтому
  бесплатные уровни и уровни дешевле 1 ₽ отображаются без возможности оплаты.
  Самоподписка запрещена. Для действующей подписки бэкенд возвращает
  `subscription_active`, а интерфейс предлагает перейти к управлению.

### Согласование с API

`Payment` содержит результат, сумму и период. Для автора и уровня используются
сведения из истории в памяти текущей сессии или поиск по первым пяти страницам
истории. Если сведения недоступны, видны остальные данные платежа. В
`PaymentHistory` есть имя уровня, поэтому повторная оплата появляется только
при одном идентичном имени среди доступных публичных уровней автора и
включённой оплате. Переименование или архивирование может скрыть повтор.
Для надёжной привязки можно добавить в ответ `Payment` поля `nickname`,
`displayName`, `tierId` и `tierName`.

Новый checkout обычно возвращает `queued` без ссылки. В этом случае сразу
открывается статус платежа. Повтор с теми же уровнем, ценой и согласием
возвращает тот же открытый платёж. При других условиях сервер возвращает
`checkout_terms_conflict`. Если API всё же вернёт открытый счёт с другой
суммой, интерфейс покажет эту сумму и дождётся решения пользователя. При
`price_changed` цены загружаются заново и требуется новое подтверждение.
При `invalid_price` выбор снимается. Внешняя ссылка должна быть абсолютной
HTTPS-ссылкой на `yookassa.ru` или `yoomoney.ru`, как в проверке бэкенда.

Суммы форматируются из копеек, даты отображаются в часовом поясе браузера.
Для отсутствующих дат выводится прочерк. Плашка тестового магазина видна и до
появления платежей. `test: true` в ответе подтверждает режим конкретного платежа.

## Validation

```sh
pnpm generate:api
pnpm check
pnpm exec vitest run --project server
pnpm exec playwright install chromium
pnpm exec playwright test
pnpm build
```

`generate:api` regenerates `src/lib/api/schema.d.ts` from `docs/openapi.yaml`.
Browser tests start the production preview and mock API responses. They cover
CSRF cookie/header transmission, exact password preservation, Unicode validation,
recoverable failures, verification confirmation, discovery and responsive layout.
Reader tests simulate checkout, the provider return, payment polling, and
subscription changes. Production builds use `adapter-node` and start with `node build`.
