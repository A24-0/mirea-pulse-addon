#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export LC_ALL="${LC_ALL:-en_US.UTF-8}"
export PATH="/opt/homebrew/opt/postgresql@18/bin:/usr/local/opt/postgresql@18/bin:$PATH"
mkdir -p .runtime
chmod 700 .runtime
root="$PWD"
db="$root/.runtime/db"
sock="$root/.runtime"
if [[ "${1:-}" = stop ]]; then
 if [[ -f .runtime/api.pid ]] && ps -p "$(cat .runtime/api.pid)" -o command= |grep -q 'bash .*run.sh'; then kill "$(cat .runtime/api.pid)"; sleep 2; fi
 if pg_ctl -D "$db" status >/dev/null; then pg_ctl -D "$db" stop; fi
 exit
fi
if [[ ! -x .runtime/venv/bin/python ]]; then python3 -m venv .runtime/venv; fi
source .runtime/venv/bin/activate
source prepare-media.sh
if ! cmp -s backend/requirements.txt .runtime/installed; then
 python -m pip install -r backend/requirements.txt
 cp backend/requirements.txt .runtime/installed
fi
if [[ "${1:-}" != test ]]; then
 npm ci --no-audit --no-fund
 npm run build
fi
if [[ ! -f "$db/PG_VERSION" ]]; then initdb -D "$db" -U pulse -A trust --encoding=UTF8 --locale=C >/dev/null; fi
if ! pg_ctl -D "$db" status >/dev/null; then
 pg_ctl -D "$db" -l "$root/.runtime/postgres.log" -o "-p 55444 -k '$sock' -h ''" start
fi
export PGHOST="$sock" PGPORT=55444 PGUSER=pulse
for name in pulse pulse_test; do
 if ! psql -d postgres -Atc "select 1 from pg_database where datname='$name'" | grep -q 1; then createdb "$name"; fi
done
export DATABASE_URL="postgresql+psycopg://pulse@/pulse?host=$sock&port=55444"
export TEST_DATABASE_URL="postgresql+psycopg://pulse@/pulse_test?host=$sock&port=55444"
export PULSE_DEMO=1
export PULSE_DEFAULT_POINTS="${PULSE_DEFAULT_POINTS-5}"
cd backend
DATABASE_URL="$TEST_DATABASE_URL" alembic upgrade head
if [[ "${1:-}" = test ]]; then exec python -m pytest -q; fi
alembic upgrade head
export PULSE_AUTH_ORIGIN=http://127.0.0.1:8094
python -m app.seed
if [[ -n "${PULSE_EVENT_FEEDS:-}" ]]; then
 python -m app.sources || echo "Часть источников недоступна, сохранены предыдущие данные" >&2
fi
cd "$root"
(cd backend && go build -o ../.runtime/shared-api ./cmd/server)
echo $$ > .runtime/api.pid
children=()
cleanup() {
  for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
  rm -f .runtime/api.pid
}
trap cleanup EXIT
trap 'exit 0' INT TERM
PORT=8094 DB_PATH="$root/.runtime/shared.db" .runtime/shared-api &
children+=($!)
(cd backend && exec python -m uvicorn app.main:app --host 127.0.0.1 --port 5194) &
children+=($!)
export PULSE_EVENTS_TARGET=http://127.0.0.1:5194 PULSE_API_TARGET=http://127.0.0.1:8094
(exec node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5195 --strictPort) &
children+=($!)
echo "http://127.0.0.1:5195/events"
while true; do
  for pid in "${children[@]}"; do kill -0 "$pid" 2>/dev/null || exit 1; done
  sleep 1
done
