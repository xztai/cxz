#!/bin/bash
# Manual export. Only an age public recipient belongs on the server.
set -euo pipefail
umask 077
: "${PGHOST:?}" "${PGPASSWORD:?}" "${POSTGRES_USER:?}" "${POSTGRES_DB:?}"
: "${S3_ACCESS_KEY:?}" "${S3_SECRET_KEY:?}" "${S3_BUCKET:?}" "${S3_ENDPOINT:?}" "${S3_REGION:?}"
: "${BACKUP_RECIPIENT:?}"
[[ "$BACKUP_RECIPIENT" =~ ^age1[a-z0-9]+$ ]] || { echo "Invalid age recipient" >&2; exit 1; }
[[ "$S3_SECURE" = true && "$S3_VIRTUAL_HOST" = true ]] || exit 1
export PGCONNECT_TIMEOUT=8 PGPORT="${PGPORT:-5432}"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
object="exports/$(date -u +%Y%m%dT%H%M%SZ)-$(cat /proc/sys/kernel/random/uuid).dump.age"
pg_dump --format=custom --no-password --lock-wait-timeout=8s --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" |
  age -r "$BACKUP_RECIPIENT" -o "$tmp/export"
digest=$(sha256sum "$tmp/export" | cut -d' ' -f1)
# Keep credentials out of the command line, URL and log.
printf 'user = "%s:%s"\n' "$S3_ACCESS_KEY" "$S3_SECRET_KEY" |
  curl -q --config - --silent --show-error --fail --max-time 120 \
    --aws-sigv4 "aws:amz:$S3_REGION:s3" --header "x-amz-content-sha256: $digest" \
    --header 'Content-Type: application/octet-stream' --upload-file "$tmp/export" \
    --output /dev/null "https://$S3_BUCKET.$S3_ENDPOINT/$object"
printf 'Encrypted database export completed. SHA-256 %s\n' "$digest"
