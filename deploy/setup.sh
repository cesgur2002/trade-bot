#!/usr/bin/env bash
# Freqtrade + WebUI cloud setup — Ubuntu 24.04
set -euo pipefail

echo "==> Updating system"
apt-get update && apt-get install -y python3.12 python3.12-venv python3-pip git curl

echo "==> Cloning repo"
cd /opt
if [ ! -d freqtrade-develop ]; then
  git clone https://github.com/freqtrade/freqtrade.git freqtrade-develop || true
fi
cd /opt/freqtrade-develop

echo "==> Creating venv + installing"
python3.12 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -e .

echo "==> Ensuring user_data exists"
mkdir -p user_data/strategies user_data/data user_data/logs
[ -f user_data/strategies/SampleStrategy.py ] || cp freqtrade/templates/sample_strategy.py user_data/strategies/
[ -f user_data/config.json ] || cp user_data/config.example.json user_data/config.json 2>/dev/null || true

echo "==> Installing systemd units"
cp deploy/systemd/freqtrade.service /etc/systemd/system/
cp deploy/systemd/webui.service /etc/systemd/system/
sed -i 's|/opt/freqtrade-develop|/opt/freqtrade-develop|g' /etc/systemd/system/freqtrade.service /etc/systemd/system/webui.service
systemctl daemon-reload
systemctl enable --now freqtrade webui

echo "==> Installing cloudflared"
if ! command -v cloudflared >/dev/null; then
  curl -L https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb
fi

echo "==> Done. Edit /opt/freqtrade-develop/.env then: systemctl restart freqtrade webui"
echo "    For domain: cloudflared tunnel login && cloudflared tunnel create freqtrade"
