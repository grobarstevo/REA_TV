#!/bin/bash
# Google Cloud runs this on the always-on server each time it starts (CLOUD.md, step 2).
# It installs Node.js 22 and Tailscale, adds swap memory for the small free server, and sets up a
# service that runs Quant Terminal once your PC has copied it in (node scripts/cloud.js deploy).
# Safe to run again: every step checks first.
set -euo pipefail

# The free e2-micro has 1 GB of memory: 1 GB of swap keeps installs and the app comfortable.
if [ ! -f /swapfile ]; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if ! command -v node >/dev/null 2>&1 || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

command -v tailscale >/dev/null 2>&1 || curl -fsSL https://tailscale.com/install.sh | sh

# The app runs as its own user, with its data in /var/lib/quant-terminal/data.
id qt >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/quant-terminal --shell /usr/sbin/nologin qt
mkdir -p /opt/quant-terminal /var/lib/quant-terminal/data
chown -R qt:qt /var/lib/quant-terminal

cat >/etc/systemd/system/quant-terminal.service <<'UNIT'
[Unit]
Description=Quant Terminal (always-on copy, delayed data)
After=network-online.target tailscaled.service
Wants=network-online.target
ConditionPathExists=/opt/quant-terminal/server.js

[Service]
User=qt
WorkingDirectory=/opt/quant-terminal
Environment=PORT=3777
Environment=QT_DATA_DIR=/var/lib/quant-terminal/data
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload
systemctl enable quant-terminal
systemctl restart quant-terminal || true
