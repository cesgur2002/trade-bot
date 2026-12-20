# Freqtrade Trading Panel — Proje Dokümantasyonu

> Son güncelleme: 2026-12-20
> Repo: <https://github.com/cesgur2002/trade-bot>

## 1. Proje Özeti

Cloudflare Worker üzerinde çalışan **çok-stratejili sanal trading botu + web paneli**. Tüm sistem Cloudflare'de — PC kapalı olsa bile bot 7/24 çalışır. Freqtrade artık sadece backtest/araştırma aracı olarak kullanılıyor (PC'de, bot kapalı).

**Güvenlik durumu:** Bot %100 sanal (virtual wallet, D1'de). Gerçek Binance emri YOK — sadece public market data. Panel şifresi D1'de, Telegram token `wrangler secret` olarak saklı.

## 2. Mimari

```text
Tarayıcı (telefon/PC)
      │ HTTPS
      ▼
Cloudflare Worker: freqtrade-panel
  https://freqtrade-panel.cesgts2002.workers.dev
  ├─ /login, /account          → D1 users tablosu (SHA-256)
  ├─ /api/bot/status           → bot durumu (30 strateji)
  ├─ /api/bot/run              → manuel tetikleme (admin)
  ├─ /api/bg                   → giriş arka planı ayarı
  └─ cron */15 * * * *         → runBot() otomatik
      │
      ├─ Binance public API (data-api.binance.vision — api.binance.com CF IP'lerini bloklar)
      ├─ Telegram bildirimleri (@Cesgts_bot)
      └─ D1 freqtrade-users:
           users, settings, bot_pairs, bot_trades, bot_wallet, bot_equity   (eski tek-bot)
           mb_wallet, mb_positions, mb_trades, mb_equity                   (yeni çok-bot)
```

## 3. Bot Ekosistemi (worker/src/bot.ts)

- **5 temel strateji** (hepsi 4h, Binance spot verisi):
  - `b1` RSITrend: BTC rejim (close>EMA200) + pair close>EMA200 + RSI14 50 cross
  - `b2` EMA50x200 cross
  - `b3` Donchian breakout (20 high / 10 low)
  - `b4` Keltner ATR breakout (EMA20 + 2×ATR14)
  - `b5` Ensemble: b1+b2+b3'ün 2/3 oylaması
- **26 kombinasyon botu**: tüm alt-kümeler (2'li..5'li), çoğunluk oylaması. `b2_b5` backtest'te battı → devre dışı.
- **Toplam: 30 bot** × $1,000 sanal cüzdan = $30,000 sanal
- Ortak kurallar: $50/trade, -%10 stoploss, %0.1 fee, 10 pair (BTC ETH SOL BNB XRP ADA AVAX LINK DOT LTC)
- Rejim filtresi: BTC EMA200 altındayken b1/b5 giriş yapmaz; rejim değişiminde Telegram bildirimi

## 4. Erişim Bilgileri

- **Panel:** https://freqtrade-panel.cesgts2002.workers.dev
- **Kullanıcı:** `admincesur` (şifre D1'de / `.env`'de yedek — kullanıcı değişebilir `/account`)
- **Telegram bot:** @Cesgts_bot → chat_id `7548804914`
- **Cloudflare:** hesap `cesgts2002`, worker `freqtrade-panel`, D1 `freqtrade-users` (id `778b7660-...`)
- **GitHub:** `git@github.com:cesgur2002/trade-bot.git` (SSH deploy key)

## 5. Komutlar

```bash
# Worker deploy (worker/ içinden)
npx wrangler deploy

# Manuel bot tetikleme (admin session gerekir)
curl -c cj.txt -X POST https://freqtrade-panel.cesgts2002.workers.dev/api/auth/login \
  -H "Content-Type: application/json" -d '{"username":"admincesur","password":"..."}'
curl -b cj.txt -X POST https://freqtrade-panel.cesgts2002.workers.dev/api/bot/run

# Bot durumu
curl -b cj.txt https://freqtrade-panel.cesgts2002.workers.dev/api/bot/status

# Backtest (freqtrade, 10 pair config)
.venv/Scripts/freqtrade.exe backtesting --strategy <Strat> --timerange 20240101-20261201 -c user_data/config_bt.json --fee 0.001

# 26 combo dosyasını yeniden üret
gen_combos.py   # → user_data/strategies/Combo_*.py
```

## 6. Backtest Sonuçları (10 pair, 2024-03→2026-12, fee %0.1)

| Strateji | Getiri | Not |
|---|---|---|
| rsitrend (b1) | +%20.6 | Tek şampiyon, DD %7.1 |
| keltner (b4) | +%16.3 | Win%35.5 |
| Combo b1+b4 | +%11.95 | Win%56, DD %0.79 — en iyi risk/ getiri |
| Combo b3+b4 | +%11.81 | |
| Combo b2+b5 | -%14.38 | ❌ devre dışı |
| EnsembleStrategy | +%8.3 | 96 işlem, DD %3.25 |

Rejim notu: kârların çoğu 2024 boğasından; ayı/yatay dönemde ~%0 (bekleme doğru davranış).

## 7. Kritik Dosyalar

- `worker/src/bot.ts` — tüm bot mantığı (strateji tanımları + DB + Telegram)
- `worker/src/index.ts` — auth, proxy, endpoint'ler
- `worker/wrangler.toml` — config (TG_TOKEN/TG_CHAT_ID secret'ta, vars'ta YOK)
- `webui/index.html` → `worker/public/index.html` kopyası (ikisini de güncelle!)
- `user_data/config_bt.json` — 10 pair'li backtest config'i
- `user_data/data/binance/` — 4h/1h/5m feather verileri (2024-01→2026-11)

## 8. Bilinen Notlar

- `data-api.binance.vision` mirror kullanılıyor — `api.binance.com` Cloudflare IP'lerini 403 ile blokluyor
- Worker cron `*/15dk` — `last_run` D1 `settings` tablosunda, panelde görünür
- Freqtrade PC botu KAPALI — sadece backtest için kullanılıyor
- `start_all.ps1` eski freqtrade+tunnel kurulumunu başlatır (artık gerekli değil)
- Eski tek-bot tabloları (bot_pairs vb.) duruyor ama kullanılmıyor; yenileri `mb_*`
