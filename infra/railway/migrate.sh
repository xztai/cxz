#!/bin/sh
# Railway runs this once before replacing the running application.
set -eu
cd /app/railway
: "${PGHOST:?}" "${POSTGRES_DB:?}" "${POSTGRES_USER:?}" "${PGPASSWORD:?}" "${APP_ORIGIN:?}"
: "${MIGRATE_DATABASE_PASSWORD:?}" "${API_DATABASE_PASSWORD:?}" "${WORKER_DATABASE_PASSWORD:?}"
export PGCONNECT_TIMEOUT=8 PGPORT="${PGPORT:-5432}"
ROLE_PHASE=bootstrap sh db-roles.sh >/dev/null
DATABASE_URL="postgres://etheyl_migrator:$MIGRATE_DATABASE_PASSWORD@$PGHOST:$PGPORT/$POSTGRES_DB?sslmode=$PGSSLMODE" etheyl migrate
ROLE_PHASE=grants sh db-roles.sh >/dev/null
if [ -n "${FIRST_ADMIN_PASSWORD:-}" ]; then
  admin_count=$(psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc 'SELECT count(*) FROM users WHERE is_admin')
  if [ "$admin_count" = 0 ]; then
    export DATABASE_URL="postgres://etheyl_api:$API_DATABASE_PASSWORD@$PGHOST:$PGPORT/$POSTGRES_DB?sslmode=$PGSSLMODE"
    printf '%s\n' "$FIRST_ADMIN_PASSWORD" | etheyl admin --nickname moderator --email moderator@example.test --password-stdin
  fi
fi

# An operator can request an encrypted export for this deployment only.
if [ -n "${BACKUP_RECIPIENT:-}" ]; then
  /app/railway/export.sh
fi
