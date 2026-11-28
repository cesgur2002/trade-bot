# Trade Bot — Freqtrade Panel

Binance'de **dry-run** modda çalışan Freqtrade botu + özel web yönetim paneli.
Panel; bot kontrolü, canlı loglar, strateji geliştirme/backtest, ayarlar ve
Cloudflare üzerinden kimlik doğrulamalı uzak erişim içerir.

> Detaylı mimari, yapılacaklar listesi ve komutlar: **[PROJECT.md](PROJECT.md)**

## Mimari

```text
Tarayıcı → Cloudflare Worker (login + auth + proxy)
              ├── /, /login      → panel (worker/public)
              ├── /api/*         → webui/server.py (lokal)
              ├── /ft/*          → freqtrade API :8080
              └── /api/bg        → D1 settings (arka plan)
                                        │
                        cloudflared tunnel → 127.0.0.1:8081
```

- **Bot:** `freqtrade trade` — dry-run, spot, `RSIMACDStrategy`, 4 pair (BTC/ETH/SOL/BNB)
- **Panel:** `webui/index.html` + `webui/server.py` — dashboard, loglar, stratejiler, backtest, ayarlar
- **Auth:** Cloudflare Worker + D1 (`freqtrade-users`): `users`, `settings`, `reset_codes`
- **Deploy:** `worker/` → `npx wrangler deploy` → <https://freqtrade-panel.cesgts2002.workers.dev>

## Hızlı başlangıç

```bash
# 1) Sanal ortam (bir kez)
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt

# 2) Freqtrade botu (dry-run)
.venv/Scripts/freqtrade.exe trade --userdir user_data -c user_data/config.json --strategy RSIMACDStrategy

# 3) Web paneli
.venv/Scripts/python.exe webui/server.py          # http://127.0.0.1:8081

# 4) Tunnel (opsiyonel, uzak erişim için)
webui/cloudflared.exe tunnel --url http://127.0.0.1:8081 --no-autoupdate

# 5) Worker deploy (auth + login sayfası)
cd worker && npx wrangler deploy
```

## Klasör yapısı

```text
├── freqtrade/              # Freqtrade çekirdeği (upstream)
├── user_data/
│   ├── config.json         # Bot config (gitignore'da — secret içerir)
│   ├── strategies/         # SampleStrategy, RSIMACDStrategy
│   ├── data/binance/       # 5m historical data (6 ay)
│   └── logs/               # Bot logları
├── webui/
│   ├── index.html          # Panel UI (tek dosya)
│   ├── server.py           # Statik sunucu + config/strateji API
│   └── cloudflared.exe     # Tunnel binary (gitignore'da)
├── worker/
│   ├── src/index.ts        # Worker: auth, proxy, login sayfası
│   ├── public/index.html   # Panelin worker kopyası
│   └── wrangler.toml       # D1 binding, UPSTREAM, secrets
├── deploy/                 # systemd ünitleri, setup.sh
└── PROJECT.md              # Mimari + yol haritası
```

## Stratejiler

| Strateji | 6 ay backtest | Durum |
| --- | --- | --- |
| SampleStrategy | -30.9% | Örnek |
| RSIMACDStrategy | -1.06% | **Aktif** |

Detay: `PROJECT.md` → Strateji Performansı.

## Güvenlik

- Bot `dry_run: true` — gerçek para riski yok
- `.env`, `user_data/config.json`, sqlite, `.venv` → **gitignore'da, repoya girmez**
- Panel girişi: Cloudflare Worker session cookie (12 saat, HMAC imzalı)
- ⚠️ Repoya credential eklemeyin; `.env`'deki token'lar rotate edilmeli

## Lisans

Freqtrade GPL-3.0 — `LICENSE` dosyasına bakın.
