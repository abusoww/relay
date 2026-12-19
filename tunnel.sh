#!/usr/bin/env bash
set -euo pipefail

# Relay Public Mobile Scanner Tunnel Launcher (Cloudflare Tunnel over HTTP/2)
# Security: Relay middleware enforces HTTP 403 on ALL operator routes over this tunnel;
# ONLY /scan and POST /api/scan-upload (15-min HMAC QR token + rate limit) are exposed.

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed on PATH."
  echo "Install on Arch Linux: sudo pacman -S cloudflared"
  echo "Tip: You can ALREADY use same-network phone scanning via Upload Modal -> Lokal Wi-Fi QR (403-isolated!)."
  exit 1
fi

if [ -n "${CLOUDFLARE_TUNNEL_TOKEN:-}" ]; then
  echo "Starting named Cloudflare Tunnel (relay.abusov.com) via HTTP/2..."
  exec cloudflared tunnel --protocol http2 run --token "${CLOUDFLARE_TUNNEL_TOKEN}"
else
  echo "Starting instant Cloudflare Quick Tunnel to http://localhost:3000 via HTTP/2..."
  echo "Copy the printed https://*.trycloudflare.com URL into RELAY_PUBLIC_SCAN_URL in .env.local if desired."
  exec cloudflared tunnel --protocol http2 --url http://localhost:3000
fi
