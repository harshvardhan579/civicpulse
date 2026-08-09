#!/bin/sh
# Applies pending Alembic migrations, then runs whatever CMD was supplied.
#
# `set -e` means a failed migration aborts the container immediately with a
# non-zero exit instead of starting Uvicorn against a stale schema — there is
# no `|| true` anywhere in this script, so migration failures are never
# swallowed.
set -e

echo "civicpulse-backend: applying database migrations..."
alembic upgrade head
echo "civicpulse-backend: migrations up to date."

exec "$@"
