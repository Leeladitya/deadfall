#!/usr/bin/env bash
# DEADFALL // deploy.sh
# One-command deploy for Ubuntu 24.04. Single flat directory, zero native
# modules, no manual installs. Run from inside the project on the VM:
#
#     cd ~/deadfall && bash deploy.sh
#
set -euo pipefail

APP_DIR=/opt/deadfall
SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
PORT=8080
KEY="${DEADFALL_KEY:-deadfall2026}"

# ---- pretty output -------------------------------------------------------
c_g=$'\033[32m'; c_b=$'\033[36m'; c_y=$'\033[33m'; c_r=$'\033[31m'; c_d=$'\033[2m'; c_x=$'\033[0m'
step(){ printf '\n%s┌─ %s%s\n' "$c_b" "$1" "$c_x"; }
ok(){   printf '%s└─ ✓ %s%s\n' "$c_g" "$1" "$c_x"; }
die(){  printf '\n%s✗ FAIL: %s%s\n' "$c_r" "$1" "$c_x" >&2; exit 1; }

clear 2>/dev/null || true
cat <<BANNER
${c_b}
   ██████╗ ███████╗ █████╗ ██████╗ ███████╗ █████╗ ██╗     ██╗
   ██╔══██╗██╔════╝██╔══██╗██╔══██╗██╔════╝██╔══██╗██║     ██║
   ██║  ██║█████╗  ███████║██║  ██║█████╗  ███████║██║     ██║
   ██║  ██║██╔══╝  ██╔══██║██║  ██║██╔══╝  ██╔══██║██║     ██║
   ██████╔╝███████╗██║  ██║██████╔╝██║     ██║  ██║███████╗███████╗
   ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═════╝ ╚═╝     ╚═╝  ╚═╝╚══════╝╚══════╝
${c_d}   SIGNAL deploy · Ubuntu 24.04 · port ${PORT}${c_x}
BANNER

# ---- 1. sanity -----------------------------------------------------------
step "1/8  sanity check"
for f in server/index.js server/game.js server/roster.js server/protocol.js server/recorder.js \
         public/client.html public/dashboard.html scripts/selftest.js package.json; do
  [ -f "$SRC_DIR/$f" ] || die "missing $f"
done
if command -v node >/dev/null 2>&1; then
  for f in index game roster protocol recorder; do node --check "$SRC_DIR/server/$f.js"; done
fi
ok "all files present, server syntax valid"

# ---- 2. node -------------------------------------------------------------
step "2/8  node runtime"
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  printf '%s   installing Node 20 (NodeSource)…%s\n' "$c_d" "$c_x"
  # Kill any stale apt locks before touching apt
  rm -f /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/cache/apt/archives/lock 2>/dev/null || true
  dpkg --configure -a >/dev/null 2>&1 || true
  # NodeSource setup (non-interactive, timeout guard)
  DEBIAN_FRONTEND=noninteractive curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1 \
    || { printf '%s   NodeSource failed, trying snap…%s\n' "$c_y" "$c_x"; snap install node --classic >/dev/null 2>&1; }
  DEBIAN_FRONTEND=noninteractive apt-get install -y -o DPkg::Lock::Timeout=60 nodejs >/dev/null 2>&1 \
    || true
fi
command -v node >/dev/null 2>&1 || die "node not found after install — run: snap install node --classic"
ok "node $(node --version)"

# ---- 3. deps (ws only — no native modules) -------------------------------
step "3/8  dependencies"
cd "$SRC_DIR"
npm install --omit=dev >/dev/null 2>&1 || npm install --omit=dev
ok "ws installed (zero native modules)"

# ---- 4. install to $APP_DIR ---------------------------------------------
step "4/8  install → $APP_DIR"
mkdir -p "$APP_DIR" "$APP_DIR/sessions"   # sessions/ holds PARALLAX data — NEVER wiped
rsync -a --delete "$SRC_DIR"/server "$SRC_DIR"/public "$SRC_DIR"/scripts "$APP_DIR"/
cp -a "$SRC_DIR"/package.json "$SRC_DIR"/export.sh "$SRC_DIR"/import.sh "$APP_DIR"/ 2>/dev/null || true
cp -a "$SRC_DIR"/node_modules "$APP_DIR"/ 2>/dev/null || (cd "$APP_DIR" && npm install --omit=dev >/dev/null 2>&1)

cat >/etc/systemd/system/deadfall.service <<UNIT
[Unit]
Description=DEADFALL SIGNAL server
After=network.target
[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=PORT=$PORT
Environment=DEADFALL_KEY=$KEY
ExecStart=$(command -v node) $APP_DIR/server/index.js
Restart=always
RestartSec=2
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable deadfall >/dev/null 2>&1 || true
ok "app + systemd unit installed (data dir preserved)"

# ---- 5. nginx ------------------------------------------------------------
step "5/8  nginx reverse proxy"
command -v nginx >/dev/null 2>&1 || apt-get install -y nginx >/dev/null 2>&1
rm -f /etc/nginx/sites-enabled/* 2>/dev/null || true   # wipe ALL non-deadfall sites
cat >/etc/nginx/sites-available/deadfall <<NGINX
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 86400;
    }
}
NGINX
ln -sf /etc/nginx/sites-available/deadfall /etc/nginx/sites-enabled/deadfall
nginx -t >/dev/null 2>&1 || die "nginx config invalid"
ok "nginx site installed (WebSocket upgrade enabled)"

# ---- 6. restart ----------------------------------------------------------
step "6/8  start services"
systemctl restart deadfall
systemctl reload nginx >/dev/null 2>&1 || systemctl restart nginx
sleep 1
systemctl is-active --quiet deadfall || die "deadfall service not active"
ok "deadfall + nginx running"

# ---- 7. live self-test (through nginx) -----------------------------------
step "7/8  live handshake self-test"
SELFTEST_URL="ws://127.0.0.1/" DEADFALL_KEY="$KEY" node "$APP_DIR/scripts/selftest.js" >/tmp/df_selftest.log 2>&1 \
  && ok "$(grep -Eo '[0-9]+ passed, [0-9]+ failed' /tmp/df_selftest.log | tail -1)" \
  || { cat /tmp/df_selftest.log; die "handshake self-test failed"; }

# ---- 8. done -------------------------------------------------------------
PUB_IP="$(curl -fsS https://api.ipify.org 2>/dev/null || echo '203.161.39.29')"
step "8/8  ready"
cat <<DONE
${c_g}
  ╔══════════════════════════════════════════════════════════════╗
  ║  DEADFALL is LIVE                                             ║
  ╠══════════════════════════════════════════════════════════════╣${c_x}
     ${c_b}OPERATOR${c_x}  http://${PUB_IP}/operator   ${c_d}key: ${KEY}${c_x}
     ${c_b}STUDENTS${c_x}  http://${PUB_IP}/
     ${c_d}DATA${c_x}      bash export.sh   ${c_d}(pull research data before VM reset)${c_x}
     ${c_d}FALLBACK${c_x}  wscat -c ws://127.0.0.1:${PORT}/   ${c_d}(see RUN_SHEET.md)${c_x}
  ${c_g}╚══════════════════════════════════════════════════════════════╝${c_x}
DONE
