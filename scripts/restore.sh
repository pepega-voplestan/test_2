#!/bin/bash
set -euo pipefail

# Restore the database (pg_dump archive) and media for Vopli app
# Usage: ./scripts/restore.sh [prod|dev] [timestamp]
#   timestamp format: YYYYMMDD_HHMMSS
#   If no timestamp, uses the latest backup

ENV="${1:-prod}"
TIMESTAMP="${2:-}"
BACKUP_DIR="./backups"

if [ "$ENV" = "dev" ]; then
    COMPOSE_FILE="docker-compose.local.yml"
    ENV_FILE="--env-file .env.dev"
    SERVICE="api-dev"
    DB_SERVICE="postgres-dev"
    PREFIX="dev"
else
    COMPOSE_FILE="docker-compose.yml"
    ENV_FILE=""
    SERVICE="api"
    DB_SERVICE="postgres"
    PREFIX="prod"
fi

compose() { docker compose -f "$COMPOSE_FILE" $ENV_FILE "$@"; }

# If no timestamp provided, find the latest backup
if [ -z "$TIMESTAMP" ]; then
    LATEST=$(ls -1 "$BACKUP_DIR/${PREFIX}-db-"*.dump 2>/dev/null | sort | tail -n1 || true)
    if [ -z "$LATEST" ]; then
        echo "ERROR: No database backups found for $PREFIX in $BACKUP_DIR/"
        exit 1
    fi
    TIMESTAMP=$(echo "$LATEST" | sed "s|.*${PREFIX}-db-\(.*\)\.dump|\1|")
    echo "Using latest backup: $TIMESTAMP"
fi

DB_FILE="$BACKUP_DIR/${PREFIX}-db-${TIMESTAMP}.dump"
MEDIA_FILE="$BACKUP_DIR/${PREFIX}-media-${TIMESTAMP}.tar.gz"

if [ ! -f "$DB_FILE" ]; then
    echo "ERROR: Database backup not found: $DB_FILE"
    # Archives from before the switch to pg_dump hold no database at all.
    [ -f "$BACKUP_DIR/${PREFIX}-appdata-${TIMESTAMP}.tar.gz" ] && \
        echo "  ${PREFIX}-appdata-${TIMESTAMP}.tar.gz is a pre-PostgreSQL archive and contains no database."
    exit 1
fi
# A missing media archive is expected for a --no-media backup (scripts/backup.sh)
# rather than a broken one, since the two are independent steps — skip restoring
# media instead of failing the whole restore.
HAS_MEDIA=true
if [ ! -f "$MEDIA_FILE" ]; then
    HAS_MEDIA=false
fi

echo "=== Restore ($PREFIX) from $TIMESTAMP ==="
echo "  Database: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"
if [ "$HAS_MEDIA" = true ]; then
    echo "  Media:    $MEDIA_FILE ($(du -h "$MEDIA_FILE" | cut -f1))"
else
    echo "  Media:    none for this timestamp (looks like a --no-media backup) — existing /media will be left untouched"
fi
echo ""

read -p "This will OVERWRITE current data. Continue? [y/N] " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Aborted."
    exit 0
fi

# Stop everything so nothing writes or holds a connection, then bring back only Postgres
echo "Stopping containers..."
compose down 2>/dev/null || true
echo "Starting $DB_SERVICE..."
compose up -d --wait "$DB_SERVICE"

# Check the archive is readable before dropping anything
echo "Checking the database archive..."
compose exec -T "$DB_SERVICE" pg_restore --list < "$DB_FILE" > /dev/null

# Recreate the database rather than restoring over it: tables a later migration added
# would otherwise survive the restore and break the next `prisma migrate deploy`.
echo "Restoring database..."
compose exec -T "$DB_SERVICE" sh -c '
    set -e
    dropdb -U "$POSTGRES_USER" --if-exists "$POSTGRES_DB"
    createdb -U "$POSTGRES_USER" "$POSTGRES_DB"
'
compose exec -T "$DB_SERVICE" sh -c \
    'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --exit-on-error --single-transaction' \
    < "$DB_FILE"
echo "  Database OK"

# Restore media
if [ "$HAS_MEDIA" = true ]; then
    echo "Restoring media..."
    compose run --rm --no-deps \
        --entrypoint sh \
        -v "$(pwd)/$BACKUP_DIR:/backup" \
        "$SERVICE" -c "rm -rf /media/* && tar xzf /backup/${PREFIX}-media-${TIMESTAMP}.tar.gz -C /media"
else
    echo "Skipping media restore (no media backup for this timestamp)."
fi

echo ""
[ "$ENV" = "dev" ] && START="make local" || START="make prod"
echo "Restore complete. Start the app with: $START"
