#!/usr/bin/env bash
# Daily SQLite online backup with 14-day rotation.
# Example crontab entry (runs daily at 03:15 UTC):
# 15 3 * * * /opt/agent-rekrutacyjny/scripts/backup.sh >> /var/log/agent-rekrutacyjny-backup.log 2>&1

set -euo pipefail

DB_FILE="${DB_FILE:-/opt/agent-rekrutacyjny/data/agent.db}"
BACKUP_DIR="${BACKUP_DIR:-/opt/agent-rekrutacyjny/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"

if [ ! -f "$DB_FILE" ]; then
  echo "Database file not found: $DB_FILE" >&2
  exit 1
fi

umask 077
mkdir -p "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%d)"
TARGET="${BACKUP_DIR}/agent-${STAMP}.db"
TMP_TARGET="${TARGET}.tmp.$$"

cleanup() {
  rm -f "$TMP_TARGET"
}
trap cleanup EXIT

sqlite3 "$DB_FILE" ".timeout 5000" ".backup ${TMP_TARGET}"
mv -f "$TMP_TARGET" "$TARGET"

find "$BACKUP_DIR" -maxdepth 1 -type f -name 'agent-*.db' -mtime +"$RETENTION_DAYS" -delete
echo "Backup created: $TARGET"
