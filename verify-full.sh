#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/opt/postgresql@18/bin:/usr/local/opt/postgresql@18/bin:$PATH"
bash run.sh test
if [[ ! -x node_modules/.bin/vite ]]; then npm ci --no-audit --no-fund; fi
npm run build
npm test
(cd backend && go test -count=1 ./...)
source .runtime/venv/bin/activate
source prepare-media.sh
python - <<'PYTHON'
import socket
for port in (31898, 31996, 31997):
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", port)) == 0:
            raise SystemExit(f"Для тестов нужен свободный порт {port}")
PYTHON
run_project() (
local project="$1"
work=$(mktemp -d "$PWD/.runtime/check.XXXXXXXX")
db="pulse_check_${project}_$$"
export PGHOST="$PWD/.runtime" PGPORT=55444 PGUSER=pulse
createdb "$db"
children=()
cleanup(){
 if (( ${#children[@]} )); then
  for pid in "${children[@]}"; do kill "$pid" 2>/dev/null || true; done
 fi
 wait || true
 dropdb "$db"
 rm -f "$work/api" "$work/shared.db" "$work/shared.db-wal" "$work/shared.db-shm"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
export DATABASE_URL="postgresql+psycopg://pulse@/$db?host=$PGHOST&port=55444"
export PULSE_DEMO=1 PULSE_DEFAULT_POINTS=5 OLLAMA_URL=http://127.0.0.1:1
export PULSE_AUTH_ORIGIN=http://127.0.0.1:31898 PULSE_API_TARGET=http://127.0.0.1:31898 PULSE_EVENTS_TARGET=http://127.0.0.1:31996
export PULSE_E2E_URL=http://127.0.0.1:31997 PULSE_DISPOSABLE_DB=1
(cd backend && alembic upgrade head && python -m app.seed && go build -o "$work/api" ./cmd/server)
PORT=31898 DB_PATH="$work/shared.db" "$work/api" >"$work/go.log" 2>&1 &
children+=($!)
(cd backend && exec python -m uvicorn app.main:app --host 127.0.0.1 --port 31996) >"$work/events.log" 2>&1 &
children+=($!)
node node_modules/vite/bin/vite.js --port 31997 --host 127.0.0.1 --strictPort >"$work/vite.log" 2>&1 &
children+=($!)
echo "$work"
for i in {1..60}; do
 for pid in "${children[@]}"; do kill -0 "$pid" || exit 1; done
 if curl -fs "$PULSE_E2E_URL/api/health" >/dev/null && curl -fs "$PULSE_E2E_URL/api/events" >/dev/null; then
  npm run test:e2e -- --project="$project" --timeout=40000 --output="$(mktemp -d /tmp/pulse-e2e.XXXXXXXX)"
  exit 0
 fi
 sleep 1
done
exit 1
)
run_project desktop
run_project mobile
