#!/bin/bash
# Keep the demonstration on one application service. Only Caddy faces the edge.
set -euo pipefail
cd /app
: "${APP_ORIGIN:?}" "${OUTBOX_KEYS:?}" "${MAILBOX_HASH:?}" "${PGHOST:?}" "${POSTGRES_DB:?}"
: "${API_DATABASE_PASSWORD:?}" "${WORKER_DATABASE_PASSWORD:?}" "${S3_ENDPOINT:?}" "${S3_BUCKET:?}"
[[ "$DEMO_MODE" == true ]] || { echo "Use a separate build for real email delivery." >&2; exit 1; }
unset FIRST_ADMIN_PASSWORD MIGRATE_DATABASE_PASSWORD PGPASSWORD BACKUP_RECIPIENT
db_host="$PGHOST:${PGPORT:-5432}/$POSTGRES_DB?sslmode=$PGSSLMODE"
api_db="postgres://etheyl_api:$API_DATABASE_PASSWORD@$db_host"
worker_db="postgres://etheyl_worker:$WORKER_DATABASE_PASSWORD@$db_host"
mail_hash=$MAILBOX_HASH
unset API_DATABASE_PASSWORD WORKER_DATABASE_PASSWORD MAILBOX_HASH
pids=()
stop() {
  trap - TERM INT EXIT
  if (( ${#pids[@]} )); then
    kill -TERM "${pids[@]}" 2>/dev/null || true
    wait || true
  fi
}
trap stop TERM INT EXIT
env -i PATH="$PATH" HOME="$HOME" mailpit --quiet --disable-version-check --smtp-disable-rdns --max 80 --max-age 24h --webroot /_mail/ \
 --listen 127.0.0.1:8025 --smtp 127.0.0.1:1025 &
pids+=("$!")
env -i PATH="$PATH" HOME="$HOME" HOST=127.0.0.1 PORT=3000 NODE_ENV=production ORIGIN="$APP_ORIGIN" node build &
pids+=("$!")
HTTP_ADDR=127.0.0.1:8081 DATABASE_URL="$api_db" etheyl api &
pids+=("$!")
HTTP_ADDR=127.0.0.1:8082 DATABASE_URL="$worker_db" etheyl worker &
pids+=("$!")
for ((i=0; i<60; i++)); do
  if wget -qO /dev/null http://127.0.0.1:3000/health &&
     wget -qO /dev/null http://127.0.0.1:8081/api/v1/health &&
     wget -qO /dev/null http://127.0.0.1:8082/api/v1/health; then
    break
  fi
  kill -0 "${pids[@]}" || exit 1
  sleep 1
done
((i < 60)) || { echo "Startup checks failed" >&2; exit 1; }
env -i PATH="$PATH" HOME="$HOME" PORT="$PORT" MAILBOX_HASH="$mail_hash" caddy run --config /app/railway/Caddyfile --adapter caddyfile &
pids+=("$!")
wait -n || true
echo "A service exited, restarting the application." >&2
exit 1
