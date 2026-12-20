#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${RELAY_DATA_DIR:-$APP_DIR/data}"
DB_PATH="$DATA_DIR/bdu.db"
BACKUP_ROOT="${1:-$APP_DIR/../backups/manual_$(date +%Y%m%d_%H%M%S)}"

if [[ ! -f "$DB_PATH" ]]; then
  echo "[backup-db] ERROR: Database not found at $DB_PATH" >&2
  exit 1
fi

mkdir -p "$BACKUP_ROOT"

# WAL-safe consistent SQLite backup using Python's sqlite3 .backup() API
python3 - "$DB_PATH" "$BACKUP_ROOT/bdu.db" <<'PYEOF'
import sqlite3, sys
src_path, dst_path = sys.argv[1], sys.argv[2]
src = sqlite3.connect(f"file:{src_path}?mode=ro", uri=True)
dst = sqlite3.connect(dst_path)
with dst:
    src.backup(dst)
src.close()
integrity = dst.execute("PRAGMA integrity_check").fetchone()[0]
docs = dst.execute("SELECT COUNT(*) FROM documents").fetchone()[0]
audit = dst.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0]
dst.close()
if integrity != "ok":
    print(f"[backup-db] ERROR: integrity_check failed: {integrity}", file=sys.stderr)
    sys.exit(2)
print(f"[backup-db] SQLite snapshot OK: integrity={integrity}, docs={docs}, audit={audit}")
PYEOF

for sub in uploads previews attachments; do
  if [[ -d "$DATA_DIR/$sub" ]]; then
    cp -a "$DATA_DIR/$sub" "$BACKUP_ROOT/$sub"
  fi
done

echo "[backup-db] Full backup saved to: $BACKUP_ROOT"
