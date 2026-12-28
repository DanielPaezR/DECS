# Respaldo nocturno de la base de datos de DECS a Google Drive.
# Servicio "cron" de Railway: se prende a la hora programada, hace el
# respaldo, lo sube y se apaga. pg_dump tiene que ser de la misma version
# del servidor (Postgres 18) o mas nueva.
FROM postgres:18-alpine
RUN apk add --no-cache rclone
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh
ENTRYPOINT ["/usr/local/bin/backup.sh"]
