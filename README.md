# etheyl

На etheyl авторы публикуют материалы и открывают доступ по подписке. Читатели следят за авторами, оплачивают уровни доступа и обсуждают публикации. Стек проекта — Go, PostgreSQL, sqlc, goose, RustFS (S3), SvelteKit и TypeScript.

## Локальный запуск

Нужны Make, Docker с Compose и Python 3.10+. Для разработки и проверок на хосте нужны Go 1.27.4, Node.js 26.13.1 и pnpm 12 (в CI используется 12.18.0).

```sh
make init
make up
```

Приложение доступно на `http://localhost:8080`, почта Mailpit — на `http://localhost:8025`. При старте Compose собирает production-образы, применяет миграции, настраивает права БД и приватный бакет. `make down` останавливает стенд и сохраняет тома.

`make init` создаёт локальный `.env` со случайными секретами и дополняет существующие настройки. Для другого порта измените вместе `APP_PORT` и `APP_ORIGIN`. Для тестовых платежей заполните обе переменные `YOOKASSA_SHOP_ID` и `YOOKASSA_API_KEY`. Параметры Compose и отдельного процесса Go перечислены в [.env.example](.env.example).

## Разработка и сборка

Для фронтенда с горячей перезагрузкой задайте в корневом `.env` значение `APP_ORIGIN=http://localhost:5173`, выполните `make up` и запустите Vite. В этом режиме браузер открывает `http://localhost:5173`, а Vite передаёт запросы API в Compose через Caddy.

```sh
pnpm --dir frontend install --frozen-lockfile
API_PROXY_TARGET=http://localhost:8080 pnpm --dir frontend dev --host localhost --port 5173 --strictPort
```

Для отдельного API на хосте задайте переменные процесса и выполните `go run ./cmd/etheyl api` в `backend/`. По умолчанию Vite проксирует запросы в `127.0.0.1:8081`. Адрес можно сохранить в `frontend/.env`.

| Команда из корня | Действие |
| --- | --- |
| `docker compose build` | Собрать образы |
| `(cd backend && go build ./...)` | Проверить сборку всех Go-пакетов |
| `pnpm --dir frontend build` | Собрать Node-сервер в `frontend/build` |
| `ORIGIN=https://example.org node frontend/build` | Запустить собранный фронтенд на порту 3000 за прокси, который направляет `/api` в Go |
| `docker compose run --rm migrate` | Повторно применить ожидающие миграции |
| `make generate` | Обновить sqlc и типы из [OpenAPI](docs/openapi.yaml) |

Для создания администратора выполните `docker compose exec api etheyl admin --email admin@example.org --nickname admin`. Команда запросит пароль в терминале.

## Сид и проверки

На локальном стенде отключите платёжные ключи у воркера. Сидер использует Go и локальный Docker через Unix-сокет. Для видео нужен ffmpeg с libx264.

```sh
SEED_ALLOW=1 make seed SEED_FLAGS=--dry-run
SEED_ALLOW=1 make seed
```

Повторный запуск сохраняет сид. Флаг `--reset` пересоздаёт сидовые сценарии. Для входа доступны `seed-reader@seed.etheyl.test` и `seed-admin@seed.etheyl.test`, локальный пароль — `qweqweqweqweqwe`.

После установки зависимостей фронтенда установите Chromium командой `pnpm --dir frontend exec playwright install chromium`.

| Команда | Проверка |
| --- | --- |
| `make test` | Go и Vitest |
| `make lint` | golangci-lint, ESLint и Prettier |
| `make check` | Тесты, линтеры, типы Svelte/TypeScript и сборка фронтенда |
| `make test-integration` | Go с детектором гонок, отдельными PostgreSQL и RustFS |
| `make test-restore` | После интеграционных тестов — восстановление дампа и проверка прав |
| `make e2e` | Playwright на локальной preview-сборке |

Для полного E2E-прогона на отдельном стенде с сидом задайте `E2E_BASE_URL`, `E2E_ACCOUNT_MAIL_URL` (Mailpit) и `E2E_MODERATION_SEED=1`. Тесты создают и изменяют аккаунты. Тестовые сервисы Go останавливаются командой `docker compose -p etheyl-tests -f compose.test.yaml down`.
