.PHONY: init up down check lint generate test test-integration test-restore e2e seed

TEST_COMPOSE = docker compose -p etheyl-tests -f compose.test.yaml

init:
	python3 scripts/init-env.py
up:
	docker compose up --build --detach --wait
down:
	docker compose down
generate:
	cd backend && go run github.com/sqlc-dev/sqlc/cmd/sqlc@v1.31.1 generate
	cd frontend && pnpm generate:api
lint:
	pnpm --dir frontend lint
	cd backend && go run github.com/golangci/golangci-lint/v2/cmd/golangci-lint@v2.15.0 run ./...
test:
	cd backend && go test ./...
	pnpm --dir frontend test:unit --run
test-integration:
	$(TEST_COMPOSE) up --build --detach --wait
	endpoint=$$($(TEST_COMPOSE) port test-rustfs 9000) && \
		cd backend && TEST_DATABASE_URL=postgres://etheyl_test:etheyl_test@127.0.0.1:5433/etheyl_test?sslmode=disable TEST_S3_ENDPOINT="$$endpoint" go test -race -count=1 ./...
check: test lint
	cd frontend && pnpm check && pnpm build
e2e:
	cd frontend && pnpm test:e2e

test-restore:
	python3 scripts/restore-drill.py

seed:
	python3 scripts/seed.py $(SEED_FLAGS)
