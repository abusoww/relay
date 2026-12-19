#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f ".env.local" ] && [ -f "../.env.local" ]; then
  cp "../.env.local" ".env.local"
  chmod 600 ".env.local"
fi

if [ ! -d "data/seed_assets" ] || [ ! -f "data/seed_assets/erize_1812.pdf" ]; then
  node scripts/generate-seed-assets.mjs
fi

if [ ! -d ".next" ]; then
  npm run build
fi

echo "Relay (BDU • AzDOC) starting on http://localhost:3000"
exec npm run start
