#!/usr/bin/env bash
# Freqtrade + WebUI VPS kurulumu — Ubuntu 22.04/24.04 (x86_64 veya ARM64)
# Kullanim: bash setup.sh
set -euo pipefail

echo "==> Sistem guncelleniyor"
apt-get update && apt-get install -y python3 python3-venv python3-pip git curl

echo "==> Repo klonlaniyor"
cd /opt
if [ ! -d freqtrade-develop/.git ]; then
  git clone https://github.com/cesgur2002/trade-bot.git freqtrade-develop
fi
cd /opt/freqtrade-develop

echo "==> Bagimliliklar kuruluyor"
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -e .
.venv/bin/pip install -r requirements-hyperopt.txt 2>/dev/null || true

echo "==> .env kontrolu"
if [ ! -f .env ]; then
  cp .env.example .env 2>/dev/null || touch .env
  echo "UYARI: .env dosyasini duzenle (WEBUI_TOKEN, FT_PASS vb.)"
fi

echo "==> systemd servisleri kuruluyor"
cp deploy/systemd/freqtrade.service /etc/systemd/system/
cp deploy/systemd/webui.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable freqtrade webui
systemctl restart freqtrade webui

echo "==> cloudflared kuruluyor (mimari tespiti)"
ARCH=$(dpkg --print-architecture)   # amd64 veya arm64
if ! command -v cloudflared >/dev/null; then
  curl -L "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${ARCH}.deb" -o /tmp/cloudflared.deb
  dpkg -i /tmp/cloudflared.deb
fi

echo ""
echo "==> KURULUM TAMAM"
echo "    Bot:     systemctl status freqtrade"
echo "    Panel:   systemctl status webui   (port 8081)"
echo "    Loglar:  journalctl -u freqtrade -f"
echo ""
echo "    Sonraki adim: paneli disa acmak icin cloudflared tunnel veya"
echo "    dogrudan port ac (Oracle'da iptables/NSG kurallari gerekir)."
