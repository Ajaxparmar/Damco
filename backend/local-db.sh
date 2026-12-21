#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
umask 077
if [ ! -f backend/.env.db ]; then
  backend/venv/bin/python -c 'import secrets; print("POSTGRES_PASSWORD=" + secrets.token_hex(24))' > backend/.env.db
fi
unset POSTGRES_PASSWORD
docker compose --env-file backend/.env.db up -d --wait postgres
