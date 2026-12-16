#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
npm ci --no-audit --no-fund
npm run build -- --mode standalone --outDir frontend/dist
