#!/bin/sh
# Restores a backup made by the db-backup service into the running `db` container.
#   scripts/restore.sh backups/pos-20261208-020000.dump
# Stops web, realtime and worker first so nothing writes during the restore,
# and starts them again afterwards.
set -eu
file="${1:?usage: scripts/restore.sh <backup.dump>}"
[ -f "$file" ] || { echo "no such file: $file" >&2; exit 1; }
cd "$(dirname "$0")/.."
. ./.env
echo "Restoring $file into database ${POSTGRES_DB:-pos}. This replaces all current data."
printf "Type RESTORE to continue: "
read -r answer
[ "$answer" = "RESTORE" ] || { echo "cancelled"; exit 1; }
docker compose stop web realtime worker
docker compose exec -T db pg_restore --clean --if-exists --no-owner --role=pos_owner \
  -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-pos}" < "$file"
docker compose run --rm migrate
docker compose start web realtime worker
echo "Restore complete."
