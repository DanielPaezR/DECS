#!/bin/sh
# Variables (en el servicio de Railway):
#   DATABASE_URL                 ${{Postgres.DATABASE_URL}} (red interna de Railway)
#   RCLONE_CONFIG_GDRIVE_TYPE    drive
#   RCLONE_CONFIG_GDRIVE_SCOPE   drive.file  (solo ve los archivos que crea)
#   RCLONE_CONFIG_GDRIVE_TOKEN   el token que da `rclone authorize`
#   BACKUP_FOLDER                carpeta en el Drive (por defecto DECS-respaldos)
#   BACKUP_KEEP_DAYS             dias que se guardan (por defecto 14)
set -eu

: "${DATABASE_URL:?Falta DATABASE_URL}"
FOLDER="${BACKUP_FOLDER:-DECS-respaldos}"
KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y-%m-%d_%H%M)"
FILE="/tmp/decs-backup-${STAMP}.dump"

echo "Respaldo ${STAMP}: sacando pg_dump..."
pg_dump "$DATABASE_URL" -Fc -f "$FILE"

# Que el archivo se pueda leer de verdad antes de subirlo.
TABLES="$(pg_restore --list "$FILE" | grep -c "TABLE DATA" || true)"
if [ "$TABLES" -eq 0 ]; then
  echo "ERROR: el respaldo no trae datos de ninguna tabla" >&2
  exit 1
fi
echo "OK: ${TABLES} tablas, $(du -h "$FILE" | cut -f1)"

rclone copy "$FILE" "gdrive:${FOLDER}"
echo "Subido a Drive: ${FOLDER}/$(basename "$FILE")"

# Se borran los de mas de KEEP_DAYS dias (solo los de este respaldo).
rclone delete "gdrive:${FOLDER}" --min-age "${KEEP_DAYS}d" --include "decs-backup-*.dump"
echo "Listo. Se guardan los ultimos ${KEEP_DAYS} dias."
