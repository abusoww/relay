#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$APP_DIR"

echo "=== RELAY (BDU · AzDOC) STAGE LAUNCHER ==="

# 1. Verify live DB integrity before starting
python3 - "$APP_DIR/data/bdu.db" <<'PYEOF'
import sqlite3, sys
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
integ = con.execute("PRAGMA integrity_check").fetchone()[0]
docs = con.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
audit = con.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
con.close()
if integ != "ok":
    print(f"[ERROR] DB integrity failed: {integ}", file=sys.stderr)
    sys.exit(1)
print(f"[OK] Live DB healthy: integrity={integ}, docs={docs}, audit={audit}")
PYEOF

# 2. Ensure production build exists (in case 'npm run dev' previously cleared .next/BUILD_ID)
if [[ ! -f "$APP_DIR/.next/BUILD_ID" ]]; then
  echo "[INFO] Production build missing — running 'npm run build' automatically..."
  npm run build
fi

# 3. Free port 3000 if an old stale next-server is running
OLD_PID="$(ss -tlnp 2>/dev/null | awk '/:3000 / { if (match($0, /pid=([0-9]+)/, m)) print m[1] }' | head -n 1 || true)"
if [[ -n "$OLD_PID" ]]; then
  echo "[INFO] Stopping old server on :3000 (PID $OLD_PID)..."
  kill "$OLD_PID" 2>/dev/null || true
  sleep 1
fi

echo "[OK] Starting Relay with RELAY_STAGE_LOCK=true on http://localhost:3000 ..."
echo "[TIP] In a 2nd terminal run your saved 'cloudflared tunnel run --token ...' command."
exec env RELAY_STAGE_LOCK=true ./node_modules/.bin/next start -p 3000
