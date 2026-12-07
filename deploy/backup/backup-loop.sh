#!/bin/sh
# Nightly PostgreSQL backup (NFR-07): pg_dump custom format to /backups at
# BACKUP_AT (HH:MM, container time zone), keeping BACKUP_KEEP_DAYS days.
# Failures (including a full disk) are logged as ERROR lines for alerting.
set -u
BACKUP_AT="${BACKUP_AT:-02:00}"
KEEP="${BACKUP_KEEP_DAYS:-30}"

log() { echo "$(date -Iseconds) backup $*"; }

run_backup() {
  stamp="$(date +%Y%m%d-%H%M%S)"
  tmp="/backups/.pos-${stamp}.dump.partial"
  out="/backups/pos-${stamp}.dump"
  if pg_dump --format=custom --compress=6 --file="$tmp"; then
    mv "$tmp" "$out"
    log "ok file=$(basename "$out") bytes=$(wc -c < "$out")"
    find /backups -maxdepth 1 -name 'pos-*.dump' -mtime +"$KEEP" -print -delete | sed 's/^/pruned /'
  else
    rm -f "$tmp"
    avail="$(df -P /backups | awk 'NR==2 {print $4}')"
    log "ERROR pg_dump failed (free KB on /backups: ${avail})"
  fi
}

seconds_until() {
  now=$(date +%s)
  target=$(date -d "$(date +%Y-%m-%d) ${BACKUP_AT}:00" +%s 2>/dev/null || date -D '%Y-%m-%d %H:%M:%S' -d "$(date +%Y-%m-%d) ${BACKUP_AT}:00" +%s)
  [ "$target" -le "$now" ] && target=$((target + 86400))
  echo $((target - now))
}

mkdir -p /backups
log "scheduler started at=${BACKUP_AT} keep_days=${KEEP}"
if [ "${1:-}" = "--now" ]; then run_backup; exit 0; fi
while :; do
  touch /tmp/backup-loop-alive
  wait_s=$(seconds_until)
  log "next run in ${wait_s}s"
  sleep "$wait_s"
  run_backup
done
