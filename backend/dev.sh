#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec ./venv/bin/python -m uvicorn app.main:app --reload --reload-dir app "$@"
