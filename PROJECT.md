# Freqtrade Trading Panel — Proje Dokümantasyonu

> Son güncelleme: 2026-11-28
> Repo: <https://github.com/cesgur2002/trade-bot>

## 1. Proje Özeti

Binance borsasında **dry-run (sanal)** modda çalışan Freqtrade botu + üzerimize yazılmış özel web yönetim paneli. Panel; bot kontrolü, canlı loglar, strateji geliştirme/backtest, ayarlar ve giriş sayfası özelleştirme içerir. Uzak erişim Cloudflare Worker + Tunnel üzerinden sağlanır.

**Güvenlik durumu:** Bot `dry_run: true` — gerçek para riski yok. Tüm credential'lar `.env` / `wrangler.toml` / D1'de tutulur, repoya girmez.

## 2. Sistem Mimarisi

```text
┌─────────────┐   HTTPS    ┌──────────────────────────┐
│   Tarayıcı  │ ────────▶  │  Cloudflare Worker       │
│             │            │  freqtrade-panel         │
└─────────────┘            │  - Login sayfası (D1)    │
                           │  - Session cookie (HMAC) │
                           │  - /api/bg arka plan     │
                           └───────┬──────────┬───────┘
                                   │          │
                    statik varlıklar│          │ /api/*  → UPSTREAM
                    (login, panel)  │          │ /ft/*   → freqtrade API
                                   ▼          ▼
                        ┌──────────────────────────────┐
                        │  cloudflared tunnel          │
                        │  → 127.0.0.1:8081 (webui)    │
                        └──────────┬───────────────────┘
                                   │ proxy /ft/* →
                                   ▼
                        ┌──────────────────────────────┐
                        │  PC (lokal makine)           │
                        │  ├─ freqtrade bot (8080)     │
                        │  │   dry-run, RSIMACDStrategy│
                        │  ├─ webui/server.py (8081)   │
                        │  │   statik panel + config   │
                        │  └─ user_data/               │
                        │      config.json, stratejiler│
                        │      data/, logs/, sqlite    │
                        └──────────────────────────────┘

D1 veritabanı (Cloudflare): freqtrade-users
  ├─ users      → panel kullanıcıları (username, pass_sha256, role, email, timestamps)
  ├─ settings   → key/value (bg: giriş arka planı ayarları)
  └─ reset_codes→ (kullanılmıyor, eski akıştan)
```

## 3. Bileşenler

| Bileşen | Konum | Açıklama |
| --- | --- | --- |
| Freqtrade bot | `freqtrade/` + `user_data/` | Trading motoru, dry-run modu |
| Web panel | `webui/index.html`, `webui/server.py` | Dashboard, loglar, stratejiler, ayarlar |
| Cloudflare Worker | `worker/src/index.ts` | Auth (login, session), proxy, login sayfası üretimi |
| Worker public | `worker/public/` | Panel statik dosyaları (index.html kopyası) |
| D1 `freqtrade-users` | Cloudflare | Kullanıcılar + ayarlar |
| Tunnel | `webui/cloudflared.exe` | UPSTREAM URL'sini sağlar |

## 4. Portlar ve Endpoint'ler

- `8080` → Freqtrade REST API (`/api/v1/*`)
- `8081` → webui/server.py (`/api/*` config/strateji endpoint'leri)
- Worker: `/` panel, `/login`, `/api/auth/*`, `/api/bg`, `/api/*`→upstream, `/ft/*`→freqtrade

## 5. Mevcut Durum

- [x] Bot çalışıyor (dry-run, RSIMACDStrategy, 4 pair: BTC/ETH/SOL/BNB)
- [x] Panel canlı: <https://freqtrade-panel.cesgts2002.workers.dev>
- [x] Login: `admincesur` (D1, admin rolü)
- [x] Canlı loglar, force-exit, start/stop, config kaydetme
- [x] Strateji listeleme/düzenleme/oluşturma + gerçek backtest
- [x] Giriş arka planı ayarları (D1 `settings` tablosu)
- [x] GitHub'a push: `cesgur2002/trade-bot` (SSH deploy key)
- [x] 6 aylık historical data indirildi (5m, 4 pair)

## 6. Strateji Performansı (6 ay backtest, piyasa -%20)

| Strateji | İşlem | Kâr | Drawdown |
| --- | --- | --- | --- |
| SampleStrategy | 184 | -30.9% | 34% |
| RSIMACD (filtresiz) | 1147 | -55.2% | 55% |
| **RSIMACDStrategy (aktif)** | 23 | **-1.06%** | 1.9% |

Aktif strateji: RSI<30 dip + RSI toparlanması + fiyat>EMA200 filtresi. Ayı piyasasında az işlem, düşük zarar.

## 7. Yapılacaklar / Yol Haritası

### Yüksek öncelik
- [ ] **Hyperopt çalıştır** — RSIMACDStrategy parametrelerini (rsi_entry, rsi_exit, ema_trend) 6 aylık veriyle optimize et
- [ ] **Daha fazla pair / veri** — hacimli pair'ler ekle, 1h timeframe varyantı dene
- [ ] **AI optimizasyon** — `/api/ai/optimize` endpoint'i placeholder; gerçek provider (OpenAI/Anthropic) key ile bağla
- [ ] **Strateji versiyonlama** — her strateji için backtest sonuçlarını D1'e kaydet, "son performans" kolonu gerçek veri göstersin

### Orta öncelik
- [ ] **Çoklu kullanıcı / roller** — `viewer` rolü (salt-okunur panel), rol bazlı endpoint kısıtları
- [ ] **Şifre hash güçlendirme** — SHA-256 → bcrypt/salted (Workers'ta WebCrypto PBKDF2 kullanılabilir)
- [ ] **Bildirimler** — trade açılış/kapanışında Telegram/Discord webhook
- [ ] **Upstream sağlamlığı** — PC kapalıyken panelde "bot offline" banner'ı
- [ ] **Backtest geçmişi** — sonuçları kaydet, stratejiler arası karşılaştırma grafiği

### Düşük öncelik / İyileştirme
- [ ] Dashboard'daki demo trade fallback'lerini kaldır (API kapalıyken sahte veri gösteriyor)
- [ ] `/account` sayfasını kaldır veya genişlet (şu an şifre değiştirme çalışıyor)
- [ ] `reset_codes` tablosunu temizle (kullanılmıyor)
- [ ] CI: GitHub Actions ile `wrangler deploy` + test
- [ ] Monitoring: bot uptime alarmı (UptimeRobot vb.)

## 8. Bilinen Sorunlar / Riskler

| Konu | Durum |
| --- | --- |
| PC kapalıysa panel verisiz | Tunnel+bot lokal çalışıyor; Workers sadece frontend |
| Sunucu saati Binance'tan ~10sn geride | Loglarda görüldü, sinyal zamanlamasını etkileyebilir |
| `.env` içinde açık credential'lar | Cloudflare token + GitHub PAT sohbete yapıştırıldı → **rotate edilmeli** |
| Repo public | Secret yok ama kod görünür; private önerilir |
| Kâr garantisi yok | Dry-run'da bile strateji zarar edebilir; gerçek para öncesi uzun forward-test şart |

## 9. Hızlı Komutlar

```bash
# Bot başlat
time .venv/Scripts/freqtrade.exe trade --userdir user_data -c user_data/config.json --strategy RSIMACDStrategy

# Backtest
.venv/Scripts/python.exe -m freqtrade backtesting -c user_data/config.json -s RSIMACDStrategy --timerange 20260522-20261121

# WebUI
.venv/Scripts/python.exe webui/server.py   # 127.0.0.1:8081

# Tunnel
webui/cloudflared.exe tunnel --url http://127.0.0.1:8081 --no-autoupdate

# Worker deploy
cd worker && npx wrangler deploy

# D1 komut
cd worker && npx wrangler d1 execute freqtrade-users --remote --command "..."

# Git
cd .. && git push origin main
```
