#!/bin/bash
set -euo pipefail

# Backup the database (pg_dump) and media for Vopli app
# Usage: ./scripts/backup.sh [prod|dev] [--upload] [--no-media]
#   --upload: sync backups to rclone remote (requires rclone configured with "gdrive" remote)
#   --no-media: skip the media archive entirely (database only)
# Sessions and job queues live in Redis and are not backed up: after a restore
# users sign in again and scheduled jobs re-register on worker start.

ENV="${1:-prod}"
UPLOAD=false
NO_MEDIA=false
for arg in "$@"; do
    [ "$arg" = "--upload" ] && UPLOAD=true
    [ "$arg" = "--no-media" ] && NO_MEDIA=true
done

BACKUP_DIR="./backups"
TIMESTAMP=$(date +%Y%m%d_%H%M%S)
KEEP=3  # number of recent backups to keep per type

RCLONE_REMOTE="gdrive"
RCLONE_PATH="vopli-backups"
DO_VOLUME_DIR="/mnt/vopli-backups"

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

DB_FILE="${PREFIX}-db-${TIMESTAMP}.dump"
MEDIA_FILE="${PREFIX}-media-${TIMESTAMP}.tar.gz"

# Glob per type of backup made this run — drives every rotation loop below, so
# skipping media never rotates media archives away.
PATTERNS="${PREFIX}-db-*.dump"
[ "$NO_MEDIA" = false ] && PATTERNS="$PATTERNS ${PREFIX}-media-*.tar.gz"
THIS_RUN="$DB_FILE"
[ "$NO_MEDIA" = false ] && THIS_RUN="$THIS_RUN $MEDIA_FILE"

mkdir -p "$BACKUP_DIR"

echo "=== Backup ($PREFIX) - $TIMESTAMP ==="

# --- Database: pg_dump is a consistent snapshot while the app keeps running ---
# Written to .partial and renamed once pg_dump succeeds, so a failed dump never
# looks like a backup and never takes part in rotation.
echo "Backing up database (pg_dump)..."
trap 'rm -f "$BACKUP_DIR/$DB_FILE.partial"' EXIT
docker compose -f "$COMPOSE_FILE" $ENV_FILE exec -T "$DB_SERVICE" \
    sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom' \
    > "$BACKUP_DIR/$DB_FILE.partial"
mv "$BACKUP_DIR/$DB_FILE.partial" "$BACKUP_DIR/$DB_FILE"
echo "  $DB_FILE OK"

# --- Media backup ---
if [ "$NO_MEDIA" = false ]; then
    echo "Backing up media..."
    docker compose -f "$COMPOSE_FILE" $ENV_FILE run --rm --no-deps \
        --entrypoint sh \
        -v "$(pwd)/$BACKUP_DIR:/backup" \
        "$SERVICE" -c "tar czf /backup/$MEDIA_FILE -C /media ."
else
    echo "Skipping media backup (--no-media)"
fi

echo ""
echo "Backup complete:"
for FILE in $THIS_RUN; do ls -lh "$BACKUP_DIR/$FILE"; done

# Keep only the newest $KEEP files matching each pattern in a directory.
rotate() {
    local DIR="$1"
    for PATTERN in $PATTERNS; do
        # PATTERN is a glob on purpose: unquoted so the shell expands it.
        FILES=$(cd "$DIR" && ls -1t $PATTERN 2>/dev/null || true)
        COUNT=$(echo "$FILES" | grep -c . || true)
        if [ "$COUNT" -gt "$KEEP" ]; then
            echo "$FILES" | tail -n +"$((KEEP + 1))" | while read -r OLD; do
                echo "  Deleting $DIR/$OLD"
                rm -f "$DIR/$OLD"
            done
        fi
    done
}

echo ""
echo "Rotating old backups (keeping last $KEEP)..."
rotate "$BACKUP_DIR"

# --- Copy to DigitalOcean volume (prod only) ---
if [ "$ENV" != "dev" ] && [ -d "$DO_VOLUME_DIR" ]; then
    echo ""
    echo "Copying to DO volume ($DO_VOLUME_DIR)..."
    for FILE in $THIS_RUN; do cp "$BACKUP_DIR/$FILE" "$DO_VOLUME_DIR/"; done
    echo "  Copied OK"
    echo "Rotating DO volume backups (keeping last $KEEP)..."
    rotate "$DO_VOLUME_DIR"
elif [ "$ENV" != "dev" ]; then
    echo ""
    echo "DO volume not mounted at $DO_VOLUME_DIR, skipping."
fi

# --- Upload to cloud via rclone ---
if [ "$UPLOAD" = true ]; then
    if ! command -v rclone &>/dev/null; then
        echo "ERROR: rclone is not installed. Skipping upload."
        echo "  Install: https://rclone.org/install/"
        exit 1
    fi

    echo ""
    echo "Uploading to ${RCLONE_REMOTE}:${RCLONE_PATH}/${PREFIX}/..."
    INCLUDES=()
    for FILE in $THIS_RUN; do INCLUDES+=(--include "$FILE"); done
    rclone copy "$BACKUP_DIR/" "${RCLONE_REMOTE}:${RCLONE_PATH}/${PREFIX}/" "${INCLUDES[@]}" --progress

    # Rotate remote too: delete old backups beyond $KEEP
    echo "Rotating remote backups (keeping last $KEEP)..."
    for PATTERN in $PATTERNS; do
        REMOTE_FILES=$(rclone lsf "${RCLONE_REMOTE}:${RCLONE_PATH}/${PREFIX}/" \
            --include "$PATTERN" 2>/dev/null | sort -r || true)
        REMOTE_COUNT=$(echo "$REMOTE_FILES" | grep -c . || true)
        if [ "$REMOTE_COUNT" -gt "$KEEP" ]; then
            echo "$REMOTE_FILES" | tail -n +"$((KEEP + 1))" | while read -r OLD; do
                echo "  Deleting remote: $OLD"
                rclone deletefile "${RCLONE_REMOTE}:${RCLONE_PATH}/${PREFIX}/$OLD"
            done
        fi
    done

    echo "Upload complete."
fi

echo ""
echo "To restore, run: ./scripts/restore.sh $ENV $TIMESTAMP"
