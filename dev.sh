#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

GO_BIN="${GO_BIN:-$(command -v go || true)}"
if [[ -z "$GO_BIN" && -x "/opt/homebrew/bin/go" ]]; then
  GO_BIN="/opt/homebrew/bin/go"
fi
if [[ -z "$GO_BIN" ]]; then
  echo "Ошибка: Go не найден в PATH или /opt/homebrew/bin/go" >&2
  exit 1
fi

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  echo ""
  echo "Остановка серверов..."
  if [[ -n "$FRONTEND_PID" ]] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
    kill "$FRONTEND_PID" 2>/dev/null || true
  fi
  if [[ -n "$BACKEND_PID" ]] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
}

trap cleanup INT TERM EXIT

echo "Запуск Go-бэкенда (http://localhost:8080)..."
(
  cd "$BACKEND_DIR"
  exec "$GO_BIN" run ./cmd/server
) &
BACKEND_PID=$!

echo "Запуск React + Vite фронтенда (http://localhost:5173)..."
(
  cd "$ROOT_DIR"
  exec npm run dev
) &
FRONTEND_PID=$!

echo "Оба сервера запущены. Нажмите Ctrl+C для остановки."
wait
