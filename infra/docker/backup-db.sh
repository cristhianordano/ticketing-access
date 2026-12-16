#!/usr/bin/env bash
# Respaldo de la base local: un .sql.gz por ejecución en ./backups y se conservan los últimos 14.
# Uso: bash infra/docker/backup-db.sh [carpeta]. Programarlo con el Programador de tareas: wsl.exe -d <distro con docker> bash <ruta>/backup-db.sh
# shortcut: queda en la misma PC que la base; para un piloto real copiar la carpeta a otro disco o nube.
set -euo pipefail
dir="${1:-$(dirname "$0")/../../backups}"
mkdir -p "$dir"
file="$dir/acceso-$(date +%Y%m%d-%H%M%S).sql.gz"
# Se escribe aparte: un volcado fallido no debe contar como respaldo ni desplazar a los buenos en la rotación.
trap 'rm -f "$file.tmp"' EXIT
docker exec docker-db-1 pg_dump -U acceso -d acceso | gzip > "$file.tmp"
gzip -t "$file.tmp"
mv "$file.tmp" "$file"
ls -1t "$dir"/acceso-*.sql.gz | tail -n +15 | xargs -r rm --
echo "$file ($(du -h "$file" | cut -f1))"
