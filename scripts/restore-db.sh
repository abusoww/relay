#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${RELAY_DATA_DIR:-$APP_DIR/data}"
SRC_DIR="${1:-}"

if [[ -z "$SRC_DIR" || ! -f "$SRC_DIR/bdu.db" ]]; then
  echo "Usage: $0 <backup_dir_containing_bdu.db>" >&2
  echo "Example: $0 /home/klass/bdu_hackhatone/backups/golden_296docs" >&2
  exit 1
fi

# Verify backup integrity before touching live data
python3 - "$SRC_DIR/bdu.db" <<'PYEOF'
import sqlite3, sys
con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
res = con.execute("PRAGMA integrity_check").fetchone()[0]
docs = con.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
audit = con.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
con.close()
if res != "ok":
    print(f"[restore-db] ABORT: backup integrity failed: {res}", file=sys.stderr)
    sys.exit(2)
print(f"[restore-db] Source verified: integrity={res}, docs={docs}, audit={audit}")
PYEOF

# Auto-snapshot current live DB before overwriting
if [[ -f "$DATA_DIR/bdu.db" ]]; then
  PRE_RESTORE="$DATA_DIR/safety_backups/pre_restore_$(date +%Y%m%d_%H%M%S)"
  "$APP_DIR/scripts/backup-db.sh" "$PRE_RESTORE" >/dev/null || true
  echo "[restore-db] Previous state archived to: $PRE_RESTORE"
fi

# Remove stale WAL/SHM files so SQLite opens cleanly on restored DB
rm -f "$DATA_DIR/bdu.db-wal" "$DATA_DIR/bdu.db-shm"
cp -f "$SRC_DIR/bdu.db" "$DATA_DIR/bdu.db"

for sub in uploads previews attachments; do
  if [[ -d "$SRC_DIR/$sub" ]]; then
    mkdir -p "$DATA_DIR/$sub"
    cp -a "$SRC_DIR/$sub/." "$DATA_DIR/$sub/"
  fi
done

echo "[restore-db] Restore complete from: $SRC_DIR -> $DATA_DIR"
echo "[restore-db] IMPORTANT: Restart the Next.js server so globalThis.__relayDb reloads cleanly."
