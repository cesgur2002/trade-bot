// Multi-strategy mini-bot — Cloudflare Worker + D1 + Telegram
// Her strateji kendi sanal cuzdanini (1000 USDT) ve pozisyonlarini takip eder.
// Ortak: 4h mumlar, Binance spot, %0.1 fee, -%10 stoploss.

export interface BotEnv {
  DB: D1Database;
  TG_TOKEN?: string;
  TG_CHAT_ID?: string;
  BOT_PAIRS?: string;      // "BTCUSDT,ETHUSDT,..."
  BOT_STAKE?: string;      // USDT per trade per bot
}

const FEE = 0.001;
const EMA_PERIOD = 200;
const RSI_PERIOD = 14;
const RSI_ENTRY = 50;
const RSI_EXIT = 45;
const REGIME_SYMBOL = "BTCUSDT";
const KLINE_LIMIT = 1000; // EMA200'un gercekten oturmasi icin yeterli tarih (~166 gun)
const STOPLOSS = 0.10;
const TRAIL = 0.06;       // trailing stop: tepeden %6 geri cekilince cik
const TRAIL_ACT = 0.04;   // trailing sadece +%4 kardan sonra aktif
const MAX_POS = 5;        // bot basina max acik pozisyon (backtest max_open_trades=5 ile ayni)
const STAKE_PCT = 0.05;   // bakiye %5'i per trade — kar ile bileşik büyür
const STAKE_MIN = 10;
const STAKE_MAX = 250;
const WALLET_START = 1000;

// --- Strateji tanimlari ---
interface StratDef {
  name: string;
  label: string;
  members: number[]; // BASE indeksleri — cogululuk oylamasi
}

interface Candle { t: number; h: number; l: number; c: number }
interface Indicators {
  closes: number[];
  ema20: number[];
  ema50: number[];
  ema200: number[];
  rsi: number[];
  atr: number[];
  dcUpper: number[]; // onceki N high'in max'i (shift'li)
  dcLower: number[]; // onceki M low'un min'i (shift'li)
  stUp: boolean[];   // supertrend yonu: true = uptrend
}

type SignalFn = (ind: Indicators, i: number, p: number, regime: boolean) => { enter: boolean; exit: boolean };

// 5 temel strateji (1b..5b) — sinyal fonksiyonlari
const BASE: SignalFn[] = [
  // 1b RSITrend: rejim + close>EMA200 + RSI14 50 cross
  (ind, i, p, regime) => {
    const trendUp = ind.closes[i] > ind.ema200[i];
    const trendDn = ind.closes[i] < ind.ema200[i];
    const rsiUp = ind.rsi[i] > RSI_ENTRY && ind.rsi[p] <= RSI_ENTRY;
    const rsiDn = ind.rsi[i] < RSI_EXIT;
    return { enter: regime && trendUp && rsiUp, exit: rsiDn || trendDn || !regime };
  },
  // 2b EMA50x200 cross
  (ind, i, p) => {
    const crossUp = ind.ema50[i] > ind.ema200[i] && ind.ema50[p] <= ind.ema200[p];
    const crossDn = ind.ema50[i] < ind.ema200[i] && ind.ema50[p] >= ind.ema200[p];
    return { enter: crossUp, exit: crossDn };
  },
  // 3b Donchian breakout
  (ind, i) => {
    const brk = ind.closes[i] > ind.dcUpper[i] && ind.closes[i] > ind.ema200[i];
    const rev = ind.closes[i] < ind.dcLower[i] || ind.closes[i] < ind.ema200[i];
    return { enter: brk, exit: rev };
  },
  // 4b Keltner ATR breakout
  (ind, i, p) => {
    const band = (idx: number) => ind.ema20[idx] + 2.0 * ind.atr[idx];
    const brk = ind.closes[i] > band(i) && ind.closes[i] > band(p);
    const rev = ind.closes[i] < ind.ema20[i];
    return { enter: brk, exit: rev };
  },
  // 5b ensemble: 1b+2b+3b'nin 2/3 oylamasi
  (ind, i, p, regime) => {
    const votes = (idx: number) => {
      const s1b = regime && ind.closes[idx] > ind.ema200[idx]
        && ind.rsi[idx] > RSI_ENTRY && ind.rsi[idx - 1] <= RSI_ENTRY;
      const s2b = ind.ema50[idx] > ind.ema200[idx] && ind.ema50[idx - 1] <= ind.ema200[idx - 1];
      const s3b = ind.closes[idx] > ind.dcUpper[idx] && ind.closes[idx] > ind.ema200[idx];
      const s1e = ind.rsi[idx] < RSI_EXIT || ind.closes[idx] < ind.ema200[idx] || !regime;
      const s2e = ind.ema50[idx] < ind.ema200[idx] && ind.ema50[idx - 1] >= ind.ema200[idx - 1];
      const s3e = ind.closes[idx] < ind.dcLower[idx] || ind.closes[idx] < ind.ema200[idx];
      return { b: (s1b ? 1 : 0) + (s2b ? 1 : 0) + (s3b ? 1 : 0), e: (s1e ? 1 : 0) + (s2e ? 1 : 0) + (s3e ? 1 : 0) };
    };
    const cur = votes(i);
    const prv = votes(p);
    return { enter: cur.b >= 2 && prv.b < 2, exit: cur.e >= 2 && prv.e < 2 };
  },
  // 6b Supertrend: ATR bandi flip (10, 3)
  (ind, i, p) => ({
    enter: ind.stUp[i] && !ind.stUp[p],
    exit: !ind.stUp[i] && ind.stUp[p],
  }),
];

const BASE_NAMES = ["1b·RSITrend", "2b·EMA50x200", "3b·Donchian", "4b·Keltner", "5b·Ens3", "6b·Supertrend"];

// --- SHORT stratejiler (sanal short — futures gerektirmez, spot verisiyle simule) ---
// Ayi piyasasinda dususten kar: ayni veriler, ters yon.
type ShortFn = (ind: Indicators, i: number, p: number, bearOk: boolean) => { enter: boolean; exit: boolean };
const SHORT_BASE: { name: string; label: string; fn: ShortFn }[] = [
  // s1 RSIBear: ayida RSI 50 asagi kirilimi + close<EMA200
  { name: "sh1", label: "SH·RSIBear", fn: (ind, i, p, bear) => ({
    enter: bear && ind.closes[i] < ind.ema200[i] && ind.rsi[i] < 50 && ind.rsi[p] >= 50,
    exit: ind.rsi[i] > 55 || ind.closes[i] > ind.ema200[i] || !bear,
  })},
  // s2 Breakdown: ayida Donchian alt bandi kirilimi
  { name: "sh2", label: "SH·Breakdown", fn: (ind, i, p, bear) => ({
    enter: bear && ind.closes[i] < ind.dcLower[i] && ind.closes[i] < ind.ema200[i],
    exit: ind.closes[i] > ind.ema20[i] || !bear,
  })},
  // s3 SupertrendShort: supertrend asagi flip (sadece ayida)
  { name: "sh3", label: "SH·SuperST", fn: (ind, i, p, bear) => ({
    enter: bear && !ind.stUp[i] && ind.stUp[p],
    exit: ind.stUp[i] && !ind.stUp[p] || !bear,
  })},
];

// --- GRID botlar: cakis seviyelerinde al/sat, sadece uptrendde calisir (dusen bicak yok) ---
const GRID_STEP = 0.04;   // %4 kademe
const GRID_BOTS = [
  { name: "grid_btc", label: "GRID·BTC", pair: "BTCUSDT" },
  { name: "grid_eth", label: "GRID·ETH", pair: "ETHUSDT" },
];

// --- ADAY/VARYANT botlar: edge arayisi — kucuk butceyle turnuvada yarisirlar ---
// Mevcut gostergelerle (ema20/50/200, rsi, atr, donchian, supertrend) yazilmis
// tek-sinyal stratejileri. $200 baslangic; karantina+leaderboard elemeyi yapar.
const VAR_WALLET = 200;
const VARIANTS: { name: string; label: string; fn: SignalFn }[] = [
  { name: "vx1",  label: "VX·RSI45x",   fn: (ind, i, p, r) => ({ enter: r && ind.rsi[i] > 45 && ind.rsi[p] <= 45 && ind.closes[i] > ind.ema200[i], exit: ind.rsi[i] < 40 || ind.closes[i] < ind.ema200[i] }) },
  { name: "vx2",  label: "VX·RSI55x",   fn: (ind, i, p, r) => ({ enter: r && ind.rsi[i] > 55 && ind.rsi[p] <= 55 && ind.closes[i] > ind.ema50[i], exit: ind.rsi[i] < 45 || ind.closes[i] < ind.ema50[i] }) },
  { name: "vx3",  label: "VX·EMA2050",  fn: (ind, i, p) => ({ enter: ind.ema20[i] > ind.ema50[i] && ind.ema20[p] <= ind.ema50[p] && ind.closes[i] > ind.ema200[i], exit: ind.ema20[i] < ind.ema50[i] || ind.closes[i] < ind.ema200[i] }) },
  { name: "vx4",  label: "VX·DCpure",   fn: (ind, i) => ({ enter: ind.closes[i] > ind.dcUpper[i], exit: ind.closes[i] < ind.dcLower[i] }) },
  { name: "vx5",  label: "VX·DC+EMA20", fn: (ind, i) => ({ enter: ind.closes[i] > ind.dcUpper[i] && ind.closes[i] > ind.ema20[i], exit: ind.closes[i] < ind.ema20[i] }) },
  { name: "vx6",  label: "VX·Kelt2.5",  fn: (ind, i, p) => { const b = (x: number) => ind.ema20[x] + 2.5 * ind.atr[x]; return { enter: ind.closes[i] > b(i) && ind.closes[i] > b(p), exit: ind.closes[i] < ind.ema20[i] }; } },
  { name: "vx7",  label: "VX·Kelt3",    fn: (ind, i, p) => { const b = (x: number) => ind.ema20[x] + 3.0 * ind.atr[x]; return { enter: ind.closes[i] > b(i) && ind.closes[i] > b(p), exit: ind.closes[i] < ind.ema20[i] }; } },
  { name: "vx8",  label: "VX·ST+RSI",   fn: (ind, i, p) => ({ enter: ind.stUp[i] && !ind.stUp[p] && ind.rsi[i] > 50, exit: (!ind.stUp[i] && ind.stUp[p]) || ind.rsi[i] < 40 }) },
  { name: "vx9",  label: "VX·Pullback", fn: (ind, i, p, r) => ({ enter: r && ind.closes[i] > ind.ema200[i] && ind.rsi[i] > 45 && ind.rsi[p] <= 45, exit: ind.rsi[i] < 35 || ind.closes[i] < ind.ema200[i] }) },
  { name: "vx10", label: "VX·StrongTr", fn: (ind, i, p, r) => ({ enter: r && ind.ema20[i] > ind.ema50[i] && ind.ema50[i] > ind.ema200[i] && ind.rsi[i] > 55, exit: ind.rsi[i] < 45 || ind.ema50[i] < ind.ema200[i] }) },
  { name: "vx11", label: "VX·Mom1.5A",  fn: (ind, i, p, r) => ({ enter: r && ind.closes[i] > ind.closes[p] + 1.5 * ind.atr[i], exit: ind.closes[i] < ind.ema20[i] }) },
  { name: "vx12", label: "VX·Mom3A",    fn: (ind, i, p, r) => ({ enter: r && ind.closes[i] > ind.closes[p] + 3 * ind.atr[i], exit: ind.closes[i] < ind.ema20[i] || ind.rsi[i] < 40 }) },
  { name: "vx13", label: "VX·LowVolTr", fn: (ind, i, p, r) => ({ enter: r && ind.closes[i] > ind.ema200[i] && ind.atr[i] / ind.closes[i] < 0.02 && ind.rsi[i] > 50 && ind.rsi[p] <= 50, exit: ind.closes[i] < ind.ema200[i] || ind.rsi[i] < 40 }) },
  { name: "vx14", label: "VX·EMA50x",   fn: (ind, i, p, r) => ({ enter: r && ind.ema50[i] > ind.ema200[i] && ind.ema50[p] <= ind.ema200[p] && ind.rsi[i] > 50, exit: ind.ema50[i] < ind.ema200[i] || ind.rsi[i] < 40 }) },
  { name: "vx15", label: "VX·RSI60",    fn: (ind, i, p, r) => ({ enter: r && ind.rsi[i] > 60 && ind.rsi[p] <= 60 && ind.closes[i] > ind.ema200[i], exit: ind.rsi[i] < 50 || ind.closes[i] < ind.ema200[i] }) },
  { name: "vx16", label: "VX·DC+Trnd",  fn: (ind, i) => ({ enter: ind.closes[i] > ind.dcUpper[i] && ind.ema20[i] > ind.ema50[i], exit: ind.closes[i] < ind.dcLower[i] || ind.ema20[i] < ind.ema50[i] }) },
];

// 6 tek + tum kombinasyonlar (2'li..6'li) = 62 bot
// members: BASE indeksleri; sinyal = cogululuk (esik = floor(k/2)+1)
const STRATEGIES: StratDef[] = [];
BASE.forEach((_, k) => STRATEGIES.push({ name: `b${k + 1}`, label: BASE_NAMES[k], members: [k] }));
for (let mask = 1; mask < (1 << BASE.length); mask++) {
  const idxs = BASE.map((_, k) => k).filter(k => mask & (1 << k));
  if (idxs.length < 2) continue;
  const name = idxs.map(k => `b${k + 1}`).join("_");
  if (name === "b2_b5") continue; // backtest'te battı (-%14.4), devre dışı
  const label = idxs.map(k => BASE_NAMES[k].split("·")[0]).join("+");
  STRATEGIES.push({ name, label, members: idxs });
}

// --- DB ---
async function ensureTables(db: D1Database) {
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_wallet (
    bot TEXT PRIMARY KEY, balance REAL NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_positions (
    bot TEXT NOT NULL, pair TEXT NOT NULL,
    position TEXT NOT NULL DEFAULT 'flat',
    entry_price REAL NOT NULL DEFAULT 0,
    amount REAL NOT NULL DEFAULT 0,
    entry_cost REAL NOT NULL DEFAULT 0,
    last_ts INTEGER NOT NULL DEFAULT 0,
    last_price REAL NOT NULL DEFAULT 0,
    peak_price REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (bot, pair)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_trades (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot TEXT, pair TEXT, side TEXT, price REAL, amount REAL, pnl REAL, ts INTEGER,
    entry_price REAL NOT NULL DEFAULT 0
  )`).run();
  try { await db.prepare("ALTER TABLE mb_trades ADD COLUMN regime TEXT NOT NULL DEFAULT ''").run(); } catch {}
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_equity (
    bot TEXT NOT NULL, ts INTEGER NOT NULL, balance REAL NOT NULL,
    PRIMARY KEY (bot, ts)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY, value TEXT NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_grid (
    bot TEXT NOT NULL, pair TEXT NOT NULL,
    anchor REAL NOT NULL DEFAULT 0,
    coin REAL NOT NULL DEFAULT 0,
    buy_price REAL NOT NULL DEFAULT 0,
    cost REAL NOT NULL DEFAULT 0,
    last_ts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (bot, pair)
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS klines_cache (
    pair TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    last_ts INTEGER NOT NULL
  )`).run();
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_miss (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bot TEXT, pair TEXT, side TEXT, price REAL, reason TEXT, ts INTEGER,
    resolved INTEGER NOT NULL DEFAULT 0, ret REAL
  )`).run();
  // sermaye enjeksiyonlari: yeni bot eklendiginde bakiye+sermaye birlikte artsin,
  // equity grafigi bot eklenmesinde sicramasin (sadece gercek K/Z hareket etsin)
  await db.prepare(`CREATE TABLE IF NOT EXISTS mb_inject (
    ts INTEGER PRIMARY KEY, amount REAL NOT NULL
  )`).run();
  for (const s of [...STRATEGIES, ...SHORT_BASE.map(b => ({ name: b.name })), ...GRID_BOTS, ...VARIANTS]) {
    const start = s.name.startsWith("vx") ? VAR_WALLET : WALLET_START;
    const ins = await db.prepare("INSERT OR IGNORE INTO mb_wallet (bot, balance) VALUES (?, ?)")
      .bind(s.name, start).run();
    if ((ins.meta?.changes ?? 0) > 0) {
      await db.prepare("INSERT OR IGNORE INTO mb_inject (ts, amount) VALUES (?, ?)")
        .bind(Date.now(), start).run();
    }
  }
  // tek seferlik: varyantlar eklenmeden once (mb_inject bosken) 16x$200 enjeksiyonu
  await db.prepare(`INSERT INTO mb_inject (ts, amount)
    SELECT (SELECT MIN(ts) FROM mb_equity WHERE bot LIKE 'vx%'), 3200
    WHERE NOT EXISTS (SELECT 1 FROM mb_inject)`).run();
  // peak_price kolonu yoksa ekle (eski DB'ler icin)
  try { await db.prepare("ALTER TABLE mb_positions ADD COLUMN peak_price REAL NOT NULL DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE mb_positions ADD COLUMN cooldown_until INTEGER NOT NULL DEFAULT 0").run(); } catch {}
  try { await db.prepare("ALTER TABLE mb_positions ADD COLUMN entry_ts INTEGER NOT NULL DEFAULT 0").run(); } catch {}
}

async function getWallet(db: D1Database, bot: string): Promise<number> {
  const r = await db.prepare("SELECT balance FROM mb_wallet WHERE bot=?").bind(bot)
    .first<{ balance: number }>();
  return r?.balance ?? WALLET_START;
}
async function setWallet(db: D1Database, bot: string, v: number) {
  await db.prepare("INSERT INTO mb_wallet (bot, balance) VALUES (?,?) ON CONFLICT(bot) DO UPDATE SET balance=excluded.balance")
    .bind(bot, v).run();
}

interface PosRow {
  bot: string; pair: string; position: string;
  entry_price: number; amount: number; entry_cost: number;
  last_ts: number; last_price: number; peak_price: number;
  cooldown_until?: number; entry_ts?: number;
}
async function getPos(db: D1Database, bot: string, pair: string): Promise<PosRow> {
  const r = await db.prepare("SELECT * FROM mb_positions WHERE bot=? AND pair=?").bind(bot, pair)
    .first<PosRow>();
  return r ?? { bot, pair, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: 0, last_price: 0, peak_price: 0 };
}
async function savePos(db: D1Database, s: PosRow) {
  await db.prepare(`INSERT INTO mb_positions (bot, pair, position, entry_price, amount, entry_cost, last_ts, last_price, peak_price, cooldown_until, entry_ts)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(bot, pair) DO UPDATE SET position=excluded.position, entry_price=excluded.entry_price,
    amount=excluded.amount, entry_cost=excluded.entry_cost, last_ts=excluded.last_ts, last_price=excluded.last_price,
    peak_price=excluded.peak_price, cooldown_until=excluded.cooldown_until, entry_ts=excluded.entry_ts`)
    .bind(s.bot, s.pair, s.position, s.entry_price, s.amount, s.entry_cost, s.last_ts, s.last_price,
      s.peak_price || s.entry_price, s.cooldown_until ?? 0, s.entry_ts ?? 0).run();
}

// kacan firsat kaydi: enter sinyali geldi ama filtre engelledi
async function logMiss(env: BotEnv, bot: string, pair: string, side: string, price: number, reason: string) {
  try {
    const dup = await env.DB.prepare(
      "SELECT id FROM mb_miss WHERE bot=? AND pair=? AND side=? AND resolved=0 AND ts>? LIMIT 1"
    ).bind(bot, pair, side, Date.now() - 4 * 3600 * 1000).first();
    if (dup) return;
    await env.DB.prepare("INSERT INTO mb_miss (bot, pair, side, price, reason, ts) VALUES (?,?,?,?,?,?)")
      .bind(bot, pair, side, price, reason, Date.now()).run();
  } catch {}
}

async function tg(env: BotEnv, text: string) {
  if (!env.TG_TOKEN || !env.TG_CHAT_ID) return;
  try {
    await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TG_CHAT_ID, text }),
    });
  } catch (e) { console.error("tg fail", e); }
}

// --- indikatorler ---
function emaArr(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = new Array(values.length).fill(NaN);
  if (values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  out[period - 1] = sum / period;
  for (let i = period; i < values.length; i++) out[i] = values[i] * k + out[i - 1] * (1 - k);
  return out;
}
function rsiWilder(closes: number[], period: number): number[] {
  const n = closes.length;
  const out: number[] = new Array(n).fill(NaN);
  if (n <= period) return out;
  let gain = 0, loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d; else loss -= d;
  }
  let avgGain = gain / period, avgLoss = loss / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < n; i++) {
    const d = closes[i] - closes[i - 1];
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}
function rollingExtreme(arr: number[], len: number): number[] {
  // out[i] = max(arr[i-len .. i-1]) — shift'li (mevcut bar haric)
  const out: number[] = new Array(arr.length).fill(NaN);
  for (let i = len; i < arr.length; i++) {
    let m = -Infinity;
    for (let j = i - len; j < i; j++) m = Math.max(m, arr[j]);
    out[i] = m;
  }
  return out;
}
function rollingMin(arr: number[], len: number): number[] {
  const out: number[] = new Array(arr.length).fill(NaN);
  for (let i = len; i < arr.length; i++) {
    let m = Infinity;
    for (let j = i - len; j < i; j++) m = Math.min(m, arr[j]);
    out[i] = m;
  }
  return out;
}

function atrWilder(candles: Candle[], period: number): number[] {
  const n = candles.length;
  const out: number[] = new Array(n).fill(NaN);
  if (n <= period) return out;
  const tr: number[] = new Array(n).fill(0);
  for (let i = 1; i < n; i++) {
    const h = candles[i].h, l = candles[i].l, pc = candles[i - 1].c;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  let atr = 0;
  for (let i = 1; i <= period; i++) atr += tr[i];
  atr /= period;
  out[period] = atr;
  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

const KLINE_ENDPOINTS = [
  "https://data-api.binance.vision/api/v3/klines",
  "https://api.binance.com/api/v3/klines",
  "https://api-gcp.binance.com/api/v3/klines",
];

async function fetchKlines(symbol: string, bases: string[] = KLINE_ENDPOINTS): Promise<Candle[]> {
  let lastErr: any = null;
  for (const base of bases) {
    try {
      const url = `${base}?symbol=${symbol}&interval=4h&limit=${KLINE_LIMIT}`;
      const res = await fetch(url, { headers: { "User-Agent": "freqtrade-panel/1.0" } });
      if (!res.ok) { lastErr = new Error(`binance ${res.status}`); continue; }
      const raw = await res.json() as any[];
      return raw.map(k => ({ t: k[0], h: parseFloat(k[2]), l: parseFloat(k[3]), c: parseFloat(k[4]) }));
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("no endpoint");
}

function buildIndicators(candles: Candle[]): Indicators | null {
  const closes = candles.map(c => c.c);
  const highs = candles.map(c => c.h);
  const lows = candles.map(c => c.l);
  const ema20 = emaArr(closes, 20);
  const ema50 = emaArr(closes, 50);
  const ema200 = emaArr(closes, EMA_PERIOD);
  const rsi = rsiWilder(closes, RSI_PERIOD);
  const atr = atrWilder(candles, 14);
  const dcUpper = rollingExtreme(highs, 20);
  const dcLower = rollingMin(lows, 10);
  const stUp = supertrendDir(candles, atr, 3);
  const n = candles.length;
  const i = n - 2, p = i - 1;
  if (![ema20[i], ema20[p], ema50[i], ema200[i], ema50[p], ema200[p], rsi[i], rsi[p], atr[i], atr[p], dcUpper[i], dcLower[i]].every(isFinite)) return null;
  return { closes, ema20, ema50, ema200, rsi, atr, dcUpper, dcLower, stUp };
}

// klasik supertrend: (10,3) — band kirilinca yon degisir
function supertrendDir(candles: Candle[], atr: number[], mult: number): boolean[] {
  const n = candles.length;
  const out: boolean[] = new Array(n).fill(false);
  let up = false;
  for (let i = 1; i < n; i++) {
    const a = atr[i];
    if (!isFinite(a)) continue;
    const hl2 = (candles[i].h + candles[i].l) / 2;
    const ub = hl2 + mult * a, lb = hl2 - mult * a;
    const c = candles[i].c;
    // band kirilinca flip; iki band arasinda onceki yon korunur (trailing)
    if (c > ub) up = true;
    else if (c < lb) up = false;
    out[i] = up;
  }
  return out;
}

export async function runBot(env: BotEnv): Promise<string> {
  await ensureTables(env.DB);
  const allPairs = (env.BOT_PAIRS || "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT").split(",");
  // subrequest limiti: Binance CF IP'sini kisitliyor — pairleri 2 gruba bol,
  // her run sadece bir grubu isler (her pair ~30dk'da bir kontrol edilir, 4h mumda yeterli)
  const shard = Math.floor(Date.now() / (30 * 60 * 1000)) % 2;
  const pairs = allPairs.filter((_, idx) => idx % 2 === shard);
  const log: string[] = [];

  // rejim filtresi + volatilite olcumu (ATR%)
  let regimeOk = false;
  let btcAtrPct = 0;
  try {
    const btcCandles = await fetchKlines(REGIME_SYMBOL);
    const btcInd = buildIndicators(btcCandles);
    if (btcInd) {
      const i = btcCandles.length - 2;
      regimeOk = btcInd.closes[i] > btcInd.ema200[i];
      btcAtrPct = isFinite(btcInd.atr[i]) ? btcInd.atr[i] / btcInd.closes[i] : 0;
    }
  } catch (e) {
    log.push(`BTC rejim verisi alinamadi: ${e}`);
  }
  // volatilite freni: 4h ATR >%2 → stake yarim, >%3 → yeni giris yok
  const volMul = btcAtrPct > 0.03 ? 0 : btcAtrPct > 0.02 ? 0.5 : 1;

  // rejim degisimi bildirimi
  try {
    const prev = await env.DB.prepare("SELECT value FROM settings WHERE key='regime'")
      .first<{ value: string }>();
    const cur = regimeOk ? "bull" : "bear";
    if (prev?.value !== cur) {
      await tg(env, regimeOk
        ? `🐂 REJİM DEĞİŞTİ: BTC EMA200 üstünde — bot girişlere AÇILDI`
        : `🐻 REJİM DEĞİŞTİ: BTC EMA200 altında — bot nakde GEÇTİ`);
      await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('regime', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(cur).run();
    }
  } catch (e) { log.push(`rejim kayit hatasi: ${e}`); }
  const regimeTag = regimeOk ? "bull" : "bear";

  // pair basina mumlari bir kez cek — Cache API ile 4h mum basina 1 fetch
  // (onceki: her 15dk'da 20 fetch = rate limit. simdi: mum basina 1 fetch)
  const pairData = new Map<string, { candles: Candle[]; ind: Indicators; price: number; ts: number }>();
  const failed: string[] = [];
  const H4 = 4 * 3600 * 1000;
  const expectedTs = Math.floor(Date.now() / H4) * H4 - H4; // son kapanmis 4h mumun open ts'i
  const getCandles = async (sym: string): Promise<Candle[]> => {
    // D1 cache: Cache API subrequest limitine takildigi icin D1 kullan
    const hit = await env.DB.prepare("SELECT payload, last_ts FROM klines_cache WHERE pair=?")
      .bind(sym).first<{ payload: string; last_ts: number }>();
    if (hit && hit.last_ts === expectedTs) return JSON.parse(hit.payload) as Candle[];
    const candles = await fetchKlines(sym, [KLINE_ENDPOINTS[0]]);
    const lastTs = candles[candles.length - 2]?.t ?? 0;
    await env.DB.prepare(`INSERT INTO klines_cache (pair, payload, last_ts) VALUES (?,?,?)
      ON CONFLICT(pair) DO UPDATE SET payload=excluded.payload, last_ts=excluded.last_ts`)
      .bind(sym, JSON.stringify(candles), lastTs).run();
    return candles;
  };
  for (const sym of pairs) {
    try {
      const candles = await getCandles(sym);
      const ind = buildIndicators(candles);
      if (!ind) { failed.push(sym); continue; }
      pairData.set(sym, { candles, ind, price: ind.closes[candles.length - 2], ts: candles[candles.length - 2].t });
    } catch (e) { failed.push(sym); }
  }
  for (const sym of failed) {
    try {
      const candles = await fetchKlines(sym, KLINE_ENDPOINTS.slice(1));
      const ind = buildIndicators(candles);
      if (!ind) { log.push(`${sym}: yetersiz veri`); continue; }
      pairData.set(sym, { candles, ind, price: ind.closes[candles.length - 2], ts: candles[candles.length - 2].t });
    } catch (e) { log.push(`${sym}: HATA ${e}`); }
  }

  // her pair icin 6 temel sinyali BIR KEZ hesapla (CPU tasarrufu)
  // baseSig[sym][k] = { cur, prv } — cur=son kapanmis mum, prv=bir onceki
  const baseSig = new Map<string, { cur: { enter: boolean; exit: boolean }; prv: { enter: boolean; exit: boolean } }[]>();
  for (const [sym, data] of pairData) {
    const { ind, candles } = data;
    const n = candles.length;
    const i = n - 2, p = i - 1;
    baseSig.set(sym, BASE.map(fn => ({
      cur: fn(ind, i, p, regimeOk),
      prv: fn(ind, p, p - 1, regimeOk),
    })));
  }

  const now = Date.now();
  // CPU optimizasyonu: tum pozisyon+cuzdanlari 2 sorguda belleğe al,
  // DB'ye sadece islem aninda yaz (eskiden her run'da ~1300 sorgu atiliyordu)
  const posRows = await env.DB.prepare("SELECT * FROM mb_positions").all<PosRow>();
  const posMap = new Map<string, PosRow>();
  for (const r of posRows.results) posMap.set(`${r.bot}|${r.pair}`, r);
  const walRows = await env.DB.prepare("SELECT bot, balance FROM mb_wallet").all<{ bot: string; balance: number }>();
  const walMap = new Map<string, number>();
  for (const r of walRows.results) walMap.set(r.bot, r.balance);

  // strateji karne: son 30 kapanan işlemde toplam PnL negatifse yeni girişleri durdur.
  // Otomatik iyileşir — performans düzelince stake geri gelir. (karantina)
  const quar = new Map<string, number>();
  try {
    const rows = await env.DB.prepare(
      "SELECT bot, pnl FROM mb_trades WHERE side IN ('SELL','COVER') AND pnl != 0 ORDER BY ts DESC LIMIT 20000"
    ).all<{ bot: string; pnl: number }>();
    const cnt = new Map<string, number>(), sum = new Map<string, number>();
    for (const r of rows.results) {
      const c = cnt.get(r.bot) ?? 0;
      if (c >= 30) continue;
      cnt.set(r.bot, c + 1);
      sum.set(r.bot, (sum.get(r.bot) ?? 0) + r.pnl);
    }
    for (const [b, n] of cnt) if (n >= 15 && (sum.get(b) ?? 0) < 0) quar.set(b, 0);
  } catch (e) { log.push(`karne hatasi: ${e}`); }
  const stakeMul = (name: string) => (quar.get(name) ?? 1) * volMul;
  if (quar.size) log.push(`karantina: ${[...quar.keys()].join(",")} | volMul=${volMul} atr=${(btcAtrPct * 100).toFixed(2)}%`);

  // pair yogunlasma siniri: tek pair'deki toplam acik notional portfoyun %15'ini gecemez
  let totalWallet = 0;
  for (const v of walMap.values()) totalWallet += v;
  const pairCap = totalWallet * 0.15;
  const pairNotional = new Map<string, number>();
  for (const r of posMap.values()) {
    if ((r.position === "long" || r.position === "short") && r.last_price > 0)
      pairNotional.set(r.pair, (pairNotional.get(r.pair) ?? 0) + r.amount * r.last_price);
  }

  const flatPos = (bot: string, pair: string): PosRow =>
    ({ bot, pair, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: 0, last_price: 0, peak_price: 0 });
  const dirtyPos = new Set<string>(); // son fiyat guncellemesi gereken acik pozisyonlar
  // bot basina acik pozisyon sayisi (MAX_POS limiti icin)
  const openCount = new Map<string, number>();
  for (const r of posMap.values()) {
    if (r.position === "long")
      openCount.set(r.bot, (openCount.get(r.bot) ?? 0) + 1);
  }

  // equity = cuzdan + acik pozisyonlarin gerceklesmemis PnL'i
  // (yoksa acik kazanan pozisyonlar grafikte gorunmez, "duz cizgi" sorunu)
  const unrealized = (bot: string): number => {
    let u = 0;
    for (const r of posMap.values()) {
      if (r.bot !== bot || r.position === "flat" || !(r.last_price > 0) || r.entry_price <= 0) continue;
      u += r.position === "long"
        ? r.amount * (r.last_price - r.entry_price)
        : r.amount * (r.entry_price - r.last_price);
    }
    return u;
  };

  // --- portfoy drawdown korumasi: equity zirvenin %15 altina inerse long/grid girisleri durur ---
  // (short'lar serbest — zaten dususe karsi koruma gorevi goruyor)
  let ddHalt = false;
  try {
    let eq = 0;
    for (const v of walMap.values()) eq += v;
    for (const r of posMap.values()) {
      if (r.position === "long" && r.last_price > 0) eq += r.amount * r.last_price;
      if (r.position === "short" && r.last_price > 0) {
        const liab = r.amount * (r.last_price - r.entry_price);
        if (liab > 0) eq -= liab; // acik short'un gerceklesmemis zarari
      }
    }
    // grid'de tutulan coinlerin piyasa degeri de portfoye dahil
    const gridInv = await env.DB.prepare("SELECT pair, coin FROM mb_grid WHERE coin > 0").all<{ pair: string; coin: number }>();
    for (const g of gridInv.results) {
      const pd = pairData.get(g.pair);
      if (pd) eq += g.coin * pd.price;
    }
    const pk = await env.DB.prepare("SELECT value FROM settings WHERE key='peak_eq'").first<{ value: string }>();
    const peak = Math.max(parseFloat(pk?.value || "0"), eq);
    await env.DB.prepare("INSERT INTO settings (key,value) VALUES('peak_eq',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(String(peak)).run();
    const ph = await env.DB.prepare("SELECT value FROM settings WHERE key='dd_halt'").first<{ value: string }>();
    const wasHalt = ph?.value === "1";
    const dd = peak > 0 ? (peak - eq) / peak : 0;
    ddHalt = wasHalt ? dd > 0.10 : dd > 0.15; // histeresis: %15'te dur, <%10'a inene kadar acik kalma
    if (ddHalt !== wasHalt) {
      await env.DB.prepare("INSERT INTO settings (key,value) VALUES('dd_halt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
        .bind(ddHalt ? "1" : "0").run();
      await tg(env, ddHalt
        ? `🛑 DRAWDOWN KORUMASI: portföy -%${(dd * 100).toFixed(1)} — yeni long/grid girişleri durduruldu`
        : `✅ DRAWDOWN KORUMASI KALKTI — girişler yeniden açıldı`);
      log.push(`dd_halt=${ddHalt} dd=${(dd * 100).toFixed(1)}%`);
    }
  } catch (e) { log.push(`dd kontrol: ${e}`); }

  for (const strat of STRATEGIES) {
    const th = Math.floor(strat.members.length / 2) + 1;
    for (const [sym, data] of pairData) {
      try {
        const { price, ts } = data;
        // cogululuk oylamasi: uyelerin enter/exit oylarini say
        const sigs = baseSig.get(sym)!;
        let be = 0, ee = 0, bp = 0, ep = 0;
        for (const m of strat.members) {
          const s = sigs[m];
          if (s.cur.enter) be++; if (s.cur.exit) ee++;
          if (s.prv.enter) bp++; if (s.prv.exit) ep++;
        }
        const sig = { enter: be >= th && bp < th, exit: ee >= th && ep < th };

        const pkey = `${strat.name}|${sym}`;
        const state = posMap.get(pkey) ?? flatPos(strat.name, sym);
        if (state.last_ts >= ts) continue; // mum islendi

        const slHit = state.position === "long" && state.entry_price > 0
          && (state.entry_price - price) / state.entry_price >= STOPLOSS;
        // trailing stop: +%4 ustu kar varken tepeden %6 geri cekilme
        const peak = state.peak_price || state.entry_price;
        const trailHit = state.position === "long" && peak > state.entry_price * (1 + TRAIL_ACT)
          && price < peak * (1 - TRAIL);
        // maks tutma suresi: 21 gundur acik ve hareketsizse piyasadan kapat
        const timeExit = state.position === "long" && (state.entry_ts ?? 0) > 0
          && ts - (state.entry_ts ?? 0) > 21 * 24 * 3600 * 1000;

        // enter sinyali gelip de filtreye takildiysa kacan firsat olarak kaydet
        const canEnter = regimeOk && !ddHalt && (openCount.get(strat.name) ?? 0) < MAX_POS
          && (state.cooldown_until ?? 0) <= ts && (pairNotional.get(sym) ?? 0) < pairCap && stakeMul(strat.name) > 0;
        if (sig.enter && state.position === "flat" && !canEnter) {
          const reason = !regimeOk ? "regime" : ddHalt ? "dd_halt"
            : (openCount.get(strat.name) ?? 0) >= MAX_POS ? "max_pos"
            : (state.cooldown_until ?? 0) > ts ? "cooldown"
            : (pairNotional.get(sym) ?? 0) >= pairCap ? "pair_cap"
            : stakeMul(strat.name) <= 0 ? (quar.has(strat.name) ? "karantina" : "volatilite") : "bilinmeyen";
          await logMiss(env, strat.name, sym, "long", price, reason);
        }

        if (sig.enter && state.position === "flat" && canEnter) {
          const bal = walMap.get(strat.name) ?? WALLET_START;
          // bileşik stake: bakiyenin %5'i (min $10, max $250) — kâr da stake'i büyütür
          const dynStake = Math.round(Math.min(Math.max(bal * STAKE_PCT, STAKE_MIN), STAKE_MAX) * stakeMul(strat.name));
          const use = Math.min(dynStake, bal);
          if (use <= 0) { if (stakeMul(strat.name) > 0) log.push(`${strat.name}/${sym}: bakiye yok`); continue; }
          const amount = (use * (1 - FEE)) / price;
          const cost = amount * price;
          walMap.set(strat.name, bal - cost);
          const ns = { ...state, position: "long", entry_price: price, amount, entry_cost: cost, last_ts: ts, last_price: price, peak_price: price, entry_ts: ts, cooldown_until: 0 };
          posMap.set(pkey, ns);
          openCount.set(strat.name, (openCount.get(strat.name) ?? 0) + 1);
          pairNotional.set(sym, (pairNotional.get(sym) ?? 0) + cost);
          await savePos(env.DB, ns);
          await setWallet(env.DB, strat.name, bal - cost);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(strat.name, sym, "BUY", price, amount, 0, ts, price, regimeTag).run();
          await tg(env, `🟢 [${strat.label}] BUY ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} — ${strat.name} bot`);
          log.push(`${strat.name}/${sym}: BUY @ ${price.toFixed(2)}`);
        } else if ((sig.exit || slHit || trailHit || timeExit || !regimeOk) && state.position === "long") {
          const gross = state.amount * price;
          const net = gross * (1 - FEE);
          const pnl = net - state.entry_cost;
          const bal = walMap.get(strat.name) ?? WALLET_START;
          walMap.set(strat.name, bal + net);
          const ns = { ...state, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: ts, last_price: price, peak_price: 0, cooldown_until: ts + 2 * H4, entry_ts: 0 };
          posMap.set(pkey, ns);
          openCount.set(strat.name, Math.max(0, (openCount.get(strat.name) ?? 1) - 1));
          await savePos(env.DB, ns);
          await setWallet(env.DB, strat.name, bal + net);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(strat.name, sym, "SELL", price, state.amount, pnl, ts, state.entry_price, regimeTag).run();
          const pct = ((price - state.entry_price) / state.entry_price * 100).toFixed(2);
          const sgn = pnl >= 0 ? "+" : "";
          let reason = "exit signal";
          if (!regimeOk) reason = "🔄 REJİM→AYI";
          else if (timeExit && !sig.exit && !slHit && !trailHit) reason = "⏰ TIME EXIT";
          else if (trailHit && !sig.exit && !slHit) reason = "📈 TRAILING STOP";
          else if (slHit && !sig.exit) reason = "⛔ STOPLOSS";
          await tg(env, `${pnl >= 0 ? "🟢" : "🔴"} [${strat.label}] SELL ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} (${sgn}${pct}%) — ${reason} · PnL: ${sgn}${pnl.toFixed(2)} USDT`);
          log.push(`${strat.name}/${sym}: SELL(${reason}) pnl=${pnl.toFixed(2)}`);
        } else if (state.position === "long") {
          // acik pozisyon: guncel fiyat + tepe takibi (DB'ye sonda toplu yaz)
          posMap.set(pkey, { ...state, last_price: price, peak_price: Math.max(peak, price), entry_ts: state.entry_ts || state.last_ts || ts });
          dirtyPos.add(pkey);
        }
      } catch (e) {
        log.push(`${strat.name}/${sym}: HATA ${e}`);
      }
    }
    // equity snapshot (cuzdan + acik pozisyon PnL'i)
    const bal = (walMap.get(strat.name) ?? WALLET_START) + unrealized(strat.name);
    await env.DB.prepare("INSERT OR REPLACE INTO mb_equity (bot, ts, balance) VALUES (?,?,?)")
      .bind(strat.name, now, bal).run();
  }

  // --- SHORT botlar: ayida dususten sanal kar ---
  const bearOk = !regimeOk;
  const shortOpen = new Map<string, number>();
  for (const r of posMap.values()) {
    if (r.position === "short")
      shortOpen.set(r.bot, (shortOpen.get(r.bot) ?? 0) + 1);
  }
  for (const sb of SHORT_BASE) {
    for (const [sym, data] of pairData) {
      try {
        const { ind, candles } = data;
        const n = candles.length, i = n - 2, p = i - 1;
        const { price, ts } = data;
        const cur = sb.fn(ind, i, p, bearOk);
        const prv = sb.fn(ind, p, p - 1, bearOk);
        const sig = { enter: cur.enter && !prv.enter, exit: cur.exit && !prv.exit };

        const pkey = `${sb.name}|${sym}`;
        const state = posMap.get(pkey) ?? flatPos(sb.name, sym);
        if (state.last_ts >= ts) continue;

        // short stop-loss: fiyat entry'den %10 ustte → zarar durdur
        const slHit = state.position === "short" && state.entry_price > 0
          && (price - state.entry_price) / state.entry_price >= STOPLOSS;
        // short trailing: en dusukten %6 yukari donerse cik (kar kilidi)
        const low = state.peak_price || state.entry_price; // short'ta peak_price = en dusuk fiyat
        const trailHit = state.position === "short" && low > 0 && low < state.entry_price * (1 - TRAIL_ACT)
          && price > low * (1 + TRAIL);
        const timeExit = state.position === "short" && (state.entry_ts ?? 0) > 0
          && ts - (state.entry_ts ?? 0) > 21 * 24 * 3600 * 1000;

        // short icin de ayni kacan firsat kaydi
        const canEnterS = (shortOpen.get(sb.name) ?? 0) < MAX_POS
          && (state.cooldown_until ?? 0) <= ts && (pairNotional.get(sym) ?? 0) < pairCap && stakeMul(sb.name) > 0;
        if (sig.enter && state.position === "flat" && !canEnterS) {
          const reason = (shortOpen.get(sb.name) ?? 0) >= MAX_POS ? "max_pos"
            : (state.cooldown_until ?? 0) > ts ? "cooldown"
            : (pairNotional.get(sym) ?? 0) >= pairCap ? "pair_cap"
            : stakeMul(sb.name) <= 0 ? (quar.has(sb.name) ? "karantina" : "volatilite") : "bilinmeyen";
          await logMiss(env, sb.name, sym, "short", price, reason);
        }

        if (sig.enter && state.position === "flat" && canEnterS) {
          const bal = walMap.get(sb.name) ?? WALLET_START;
          const dynStake = Math.round(Math.min(Math.max(bal * STAKE_PCT, STAKE_MIN), STAKE_MAX) * stakeMul(sb.name));
          const use = Math.min(dynStake, bal);
          if (use <= 0) { if (stakeMul(sb.name) > 0) log.push(`${sb.name}/${sym}: bakiye yok`); continue; }
          const amount = use / price; // short: coine ihtiyac yok, margin rezerve
          walMap.set(sb.name, bal - use);
          const ns = { ...state, position: "short", entry_price: price, amount, entry_cost: use, last_ts: ts, last_price: price, peak_price: price, entry_ts: ts, cooldown_until: 0 };
          posMap.set(pkey, ns);
          shortOpen.set(sb.name, (shortOpen.get(sb.name) ?? 0) + 1);
          pairNotional.set(sym, (pairNotional.get(sym) ?? 0) + use);
          await savePos(env.DB, ns);
          await setWallet(env.DB, sb.name, bal - use);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(sb.name, sym, "SHORT", price, amount, 0, ts, price, regimeTag).run();
          await tg(env, `🔴 [${sb.label}] SHORT ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} — ${sb.name} bot`);
          log.push(`${sb.name}/${sym}: SHORT @ ${price.toFixed(2)}`);
        } else if ((sig.exit || slHit || trailHit || timeExit || !bearOk) && state.position === "short") {
          // short kapanis: pnl = amount*(entry - exit), margin iade + pnl
          const gross = state.amount * (state.entry_price - price);
          const net = gross * (1 - FEE);
          const pnl = net - state.entry_cost * FEE;
          const bal = walMap.get(sb.name) ?? WALLET_START;
          walMap.set(sb.name, bal + state.entry_cost + net);
          const ns = { ...state, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: ts, last_price: price, peak_price: 0, cooldown_until: ts + 2 * H4, entry_ts: 0 };
          posMap.set(pkey, ns);
          shortOpen.set(sb.name, Math.max(0, (shortOpen.get(sb.name) ?? 1) - 1));
          await savePos(env.DB, ns);
          await setWallet(env.DB, sb.name, bal + state.entry_cost + net);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(sb.name, sym, "COVER", price, state.amount, pnl, ts, state.entry_price, regimeTag).run();
          const pct = ((state.entry_price - price) / state.entry_price * 100).toFixed(2);
          const sgn = pnl >= 0 ? "+" : "";
          let reason = "exit signal";
          if (!bearOk) reason = "🔄 REJİM→BOĞA";
          else if (timeExit && !sig.exit && !slHit && !trailHit) reason = "⏰ TIME EXIT";
          else if (trailHit && !sig.exit && !slHit) reason = "📉 TRAILING STOP";
          else if (slHit && !sig.exit) reason = "⛔ STOPLOSS";
          await tg(env, `${pnl >= 0 ? "🟢" : "🔴"} [${sb.label}] COVER ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} (${sgn}${pct}%) — ${reason} · PnL: ${sgn}${pnl.toFixed(2)} USDT`);
          log.push(`${sb.name}/${sym}: COVER(${reason}) pnl=${pnl.toFixed(2)}`);
        } else if (state.position === "short") {
          // en dusuk fiyati izle (trail icin) — peak_price = lowest
          const newLow = Math.min(low, price);
          posMap.set(pkey, { ...state, last_price: price, peak_price: newLow, entry_ts: state.entry_ts || state.last_ts || ts });
          dirtyPos.add(pkey);
        }
      } catch (e) {
        log.push(`${sb.name}/${sym}: HATA ${e}`);
      }
    }
    const bal = (walMap.get(sb.name) ?? WALLET_START) + unrealized(sb.name);
    await env.DB.prepare("INSERT OR REPLACE INTO mb_equity (bot, ts, balance) VALUES (?,?,?)")
      .bind(sb.name, now, bal).run();
  }

  // --- ADAY/VARYANT botlar: kucuk butceyle edge turnuvasi (sadece long, boğa rejiminde) ---
  for (const vb of VARIANTS) {
    for (const [sym, data] of pairData) {
      try {
        const { ind, candles } = data;
        const n = candles.length, i = n - 2, p = i - 1;
        const { price, ts } = data;
        const cur = vb.fn(ind, i, p, regimeOk);
        const prv = vb.fn(ind, p, p - 1, regimeOk);
        const sig = { enter: cur.enter && !prv.enter, exit: cur.exit && !prv.exit };

        const pkey = `${vb.name}|${sym}`;
        const state = posMap.get(pkey) ?? flatPos(vb.name, sym);
        if (state.last_ts >= ts) continue;

        const slHit = state.position === "long" && state.entry_price > 0
          && (state.entry_price - price) / state.entry_price >= STOPLOSS;
        const peak = state.peak_price || state.entry_price;
        const trailHit = state.position === "long" && peak > state.entry_price * (1 + TRAIL_ACT)
          && price < peak * (1 - TRAIL);
        const timeExit = state.position === "long" && (state.entry_ts ?? 0) > 0
          && ts - (state.entry_ts ?? 0) > 21 * 24 * 3600 * 1000;

        // adaylar pair_cap'i paylasmaz — kucuk stake'ler, ayri risk havuzu
        const canEnter = regimeOk && !ddHalt && (openCount.get(vb.name) ?? 0) < MAX_POS
          && (state.cooldown_until ?? 0) <= ts && stakeMul(vb.name) > 0;
        if (sig.enter && state.position === "flat" && !canEnter) {
          const reason = !regimeOk ? "regime" : ddHalt ? "dd_halt"
            : (openCount.get(vb.name) ?? 0) >= MAX_POS ? "max_pos"
            : (state.cooldown_until ?? 0) > ts ? "cooldown"
            : stakeMul(vb.name) <= 0 ? (quar.has(vb.name) ? "karantina" : "volatilite") : "bilinmeyen";
          await logMiss(env, vb.name, sym, "long", price, reason);
        }

        if (sig.enter && state.position === "flat" && canEnter) {
          const bal = walMap.get(vb.name) ?? VAR_WALLET;
          const dynStake = Math.round(Math.min(Math.max(bal * STAKE_PCT, STAKE_MIN), STAKE_MAX) * stakeMul(vb.name));
          const use = Math.min(dynStake, bal);
          if (use <= 0) { if (stakeMul(vb.name) > 0) log.push(`${vb.name}/${sym}: bakiye yok`); continue; }
          const amount = (use * (1 - FEE)) / price;
          const cost = amount * price;
          walMap.set(vb.name, bal - cost);
          const ns = { ...state, position: "long", entry_price: price, amount, entry_cost: cost, last_ts: ts, last_price: price, peak_price: price, entry_ts: ts, cooldown_until: 0 };
          posMap.set(pkey, ns);
          openCount.set(vb.name, (openCount.get(vb.name) ?? 0) + 1);
          await savePos(env.DB, ns);
          await setWallet(env.DB, vb.name, bal - cost);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(vb.name, sym, "BUY", price, amount, 0, ts, price, regimeTag).run();
          await tg(env, `🟢 [${vb.label}] BUY ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} — ${vb.name} bot`);
          log.push(`${vb.name}/${sym}: BUY @ ${price.toFixed(2)}`);
        } else if ((sig.exit || slHit || trailHit || timeExit || !regimeOk) && state.position === "long") {
          const gross = state.amount * price;
          const net = gross * (1 - FEE);
          const pnl = net - state.entry_cost;
          const bal = walMap.get(vb.name) ?? VAR_WALLET;
          walMap.set(vb.name, bal + net);
          const ns = { ...state, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: ts, last_price: price, peak_price: 0, cooldown_until: ts + 2 * H4, entry_ts: 0 };
          posMap.set(pkey, ns);
          openCount.set(vb.name, Math.max(0, (openCount.get(vb.name) ?? 1) - 1));
          await savePos(env.DB, ns);
          await setWallet(env.DB, vb.name, bal + net);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(vb.name, sym, "SELL", price, state.amount, pnl, ts, state.entry_price, regimeTag).run();
          const pct = ((price - state.entry_price) / state.entry_price * 100).toFixed(2);
          const sgn = pnl >= 0 ? "+" : "";
          let reason = "exit signal";
          if (!regimeOk) reason = "🔄 REJİM→AYI";
          else if (timeExit && !sig.exit && !slHit && !trailHit) reason = "⏰ TIME EXIT";
          else if (trailHit && !sig.exit && !slHit) reason = "📈 TRAILING STOP";
          else if (slHit && !sig.exit) reason = "⛔ STOPLOSS";
          await tg(env, `${pnl >= 0 ? "🟢" : "🔴"} [${vb.label}] SELL ${sym.replace("USDT", "/USDT")} @ ${price.toFixed(4)} (${sgn}${pct}%) — ${reason} · PnL: ${sgn}${pnl.toFixed(2)} USDT`);
          log.push(`${vb.name}/${sym}: SELL(${reason}) pnl=${pnl.toFixed(2)}`);
        } else if (state.position === "long") {
          posMap.set(pkey, { ...state, last_price: price, peak_price: Math.max(peak, price), entry_ts: state.entry_ts || state.last_ts || ts });
          dirtyPos.add(pkey);
        }
      } catch (e) {
        log.push(`${vb.name}/${sym}: HATA ${e}`);
      }
    }
    const bal = (walMap.get(vb.name) ?? VAR_WALLET) + unrealized(vb.name);
    await env.DB.prepare("INSERT OR REPLACE INTO mb_equity (bot, ts, balance) VALUES (?,?,?)")
      .bind(vb.name, now, bal).run();
  }

  // --- GRID botlar: kademe al/sat, sadece pair uptrendde calisir ---
  const gridRows = await env.DB.prepare("SELECT * FROM mb_grid").all<any>();
  const gridMap = new Map<string, any>();
  for (const r of gridRows.results) gridMap.set(`${r.bot}|${r.pair}`, r);
  for (const gb of GRID_BOTS) {
    // pair bu shard'da islenmese bile equity yazilsin (yoksa grafik toplami eksik bot sayar)
    const writeEq = async () => {
      let bal = walMap.get(gb.name) ?? WALLET_START;
      // eldeki coin'in piyasa degerini de say (unrealized)
      const g = gridMap.get(`${gb.name}|${gb.pair}`);
      const px = data?.price ?? g?.buy_price ?? 0;
      if (g && g.coin > 0 && px > 0) bal += g.coin * px - g.cost;
      await env.DB.prepare("INSERT OR REPLACE INTO mb_equity (bot, ts, balance) VALUES (?,?,?)")
        .bind(gb.name, now, bal).run();
    };
    const data = pairData.get(gb.pair);
    if (!data) { await writeEq(); continue; }
    try {
      const { ind, candles } = data;
      const n = candles.length, i = n - 2;
      const { price, ts } = data;
      const gkey = `${gb.name}|${gb.pair}`;
      let g = gridMap.get(gkey);
      if (!g) {
        g = { bot: gb.name, pair: gb.pair, anchor: price, coin: 0, buy_price: 0, cost: 0, last_ts: 0 };
        gridMap.set(gkey, g);
      }
      if (g.last_ts >= ts) { await writeEq(); continue; }
      const pairUp = ind.closes[i] > ind.ema200[i]; // sadece uptrend — dusen bicak yok
      const bal = walMap.get(gb.name) ?? WALLET_START;

      if (g.coin <= 0) {
        // flat: anchor = son gorulen en yuksek fiyat (dip-al referansi)
        if (price > g.anchor) g.anchor = price;
        // fiyat tepeden %4 dustu ve %12'den derin degilse + uptrend → AL
        const inZone = price <= g.anchor * (1 - GRID_STEP) && price >= g.anchor * (1 - GRID_STEP * 3);
        if (pairUp && inZone && !ddHalt) {
          const dynStake = Math.round(Math.min(Math.max(bal * STAKE_PCT, STAKE_MIN), STAKE_MAX) * stakeMul(gb.name));
          const use = Math.min(dynStake, bal);
          if (use > 0) {
            const amount = (use * (1 - FEE)) / price;
            walMap.set(gb.name, bal - use);
            g.coin = amount; g.buy_price = price; g.cost = use;
            await env.DB.prepare(`INSERT INTO mb_grid (bot,pair,anchor,coin,buy_price,cost,last_ts) VALUES (?,?,?,?,?,?,?)
              ON CONFLICT(bot,pair) DO UPDATE SET anchor=excluded.anchor,coin=excluded.coin,buy_price=excluded.buy_price,cost=excluded.cost,last_ts=excluded.last_ts`)
              .bind(gb.name, gb.pair, g.anchor, g.coin, g.buy_price, g.cost, ts).run();
            await setWallet(env.DB, gb.name, bal - use);
            await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
              .bind(gb.name, gb.pair, "BUY", price, amount, 0, ts, price, regimeTag).run();
            await tg(env, `🟢 [${gb.label}] GRID AL ${gb.pair.replace("USDT", "/USDT")} @ ${price.toFixed(4)}`);
            log.push(`${gb.name}: GRID BUY @ ${price.toFixed(2)}`);
          }
        } else {
          await env.DB.prepare("UPDATE mb_grid SET anchor=?, last_ts=? WHERE bot=? AND pair=?")
            .bind(g.anchor, ts, gb.name, gb.pair).run().catch(() => {});
          g.last_ts = ts;
        }
      } else {
        // coin var: +%4 karhedefi VEYA trend kirildiysa (close<ema200) piyasa satisi
        if (price >= g.buy_price * (1 + GRID_STEP) || !pairUp) {
          const proceeds = g.coin * price * (1 - FEE);
          const pnl = proceeds - g.cost;
          const nb = (walMap.get(gb.name) ?? WALLET_START) + proceeds;
          walMap.set(gb.name, nb);
          await env.DB.prepare(`INSERT INTO mb_grid (bot,pair,anchor,coin,buy_price,cost,last_ts) VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(bot,pair) DO UPDATE SET anchor=excluded.anchor,coin=excluded.coin,buy_price=excluded.buy_price,cost=excluded.cost,last_ts=excluded.last_ts`)
            .bind(gb.name, gb.pair, price, 0, 0, 0, ts).run();
          await setWallet(env.DB, gb.name, nb);
          await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(gb.name, gb.pair, "SELL", price, g.coin, pnl, ts, g.buy_price, regimeTag).run();
          await tg(env, `🟢 [${gb.label}] GRID SAT ${gb.pair.replace("USDT", "/USDT")} @ ${price.toFixed(4)} — PnL: ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USDT`);
          log.push(`${gb.name}: GRID SELL pnl=${pnl.toFixed(2)}`);
          g.coin = 0; g.buy_price = 0; g.cost = 0; g.anchor = price; g.last_ts = ts;
        } else {
          await env.DB.prepare("UPDATE mb_grid SET last_ts=? WHERE bot=? AND pair=?").bind(ts, gb.name, gb.pair).run().catch(() => {});
          g.last_ts = ts;
        }
      }
    } catch (e) {
      log.push(`${gb.name}: HATA ${e}`);
    }
    await writeEq();
  }

  // acik pozisyonlarin guncel fiyatlarini toplu yaz
  await Promise.all([...dirtyPos].map(k => savePos(env.DB, posMap.get(k)!)));

  // rejim + son calisma
  await env.DB.prepare("INSERT INTO settings (key, value) VALUES ('last_run', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(new Date(now).toISOString()).run();
  return log.join(" | ") || "sinyal yok";
}

const statusCache = new Map<string, { t: number; data: any }>();
export async function botStatus(env: BotEnv, onlyBot?: string) {
  // UI 30sn'de bir cagiriyor; 15sn cache ile D1 yuku yarıya iner
  const ckey = onlyBot || "all";
  const cached = statusCache.get(ckey);
  if (cached && Date.now() - cached.t < 15000) return cached.data;
  await ensureTables(env.DB);
  const pairs = (env.BOT_PAIRS || "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT").split(",");
  const ALL_BOTS = [
    ...STRATEGIES,
    ...SHORT_BASE.map(s => ({ name: s.name, label: s.label, members: [] as number[] })),
    ...GRID_BOTS.map(g => ({ name: g.name, label: g.label, members: [] as number[] })),
    ...VARIANTS.map(v => ({ name: v.name, label: v.label, members: [] as number[] })),
  ].filter(b => !onlyBot || b.name === onlyBot);
  // CPU fix: pozisyonlari+cuzdanlari toplu cek (eskiden bot basina 20+ sorgu = 1300+ sorgu → 1101)
  const posAll = await env.DB.prepare("SELECT * FROM mb_positions").all<PosRow>();
  const posMap = new Map<string, PosRow>();
  for (const r of posAll.results) posMap.set(`${r.bot}|${r.pair}`, r);
  const walAll = await env.DB.prepare("SELECT bot, balance FROM mb_wallet").all<{ bot: string; balance: number }>();
  const walMap = new Map<string, number>();
  for (const r of walAll.results) walMap.set(r.bot, r.balance);
  const flatPos = (bot: string, pair: string): PosRow =>
    ({ bot, pair, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: 0, last_price: 0, peak_price: 0 });
  // paralel: 83 bot x 2 sorgu sirayla ~166 roundtrip suruyordu
  const perBot = await Promise.all(ALL_BOTS.map(async (strat) => {
    const states = pairs.map(p => posMap.get(`${strat.name}|${p}`) ?? flatPos(strat.name, p));
    // acik pozisyonlarin unrealized PnL'i — leaderboard'da gorunsun
    let unrealized = 0;
    for (const r of posMap.values()) {
      if (r.bot !== strat.name || r.position === "flat" || !(r.last_price > 0) || r.entry_price <= 0) continue;
      unrealized += r.position === "long"
        ? r.amount * (r.last_price - r.entry_price)
        : r.amount * (r.entry_price - r.last_price);
    }
    const [trades, equity] = await Promise.all([
      env.DB.prepare("SELECT * FROM mb_trades WHERE bot=? ORDER BY ts DESC LIMIT 60").bind(strat.name).all(),
      env.DB.prepare(`SELECT ts, balance FROM mb_equity WHERE bot=? ORDER BY ts DESC LIMIT ${onlyBot ? 20000 : 1500}`).bind(strat.name).all(),
    ]);
    equity.results.reverse(); // eskiden->yeni sira (DESC limit yeni kayitlari korur)
    return {
      name: strat.name,
      label: strat.label,
      balance: walMap.get(strat.name) ?? WALLET_START,
      unrealized,
      pairs: states,
      trades: trades.results,
      equity: equity.results,
    };
  }));
  const bots = perBot;
  const lastRun = await env.DB.prepare("SELECT value FROM settings WHERE key='last_run'")
    .first<{ value: string }>();
  // pair bazli toplam PnL — hangi pair'ler kazandiriyor/zarar ettiriyor
  const pairPnl = await env.DB.prepare(
    "SELECT pair, SUM(pnl) AS pnl, COUNT(*) AS n FROM mb_trades WHERE pnl != 0 GROUP BY pair ORDER BY pnl DESC"
  ).all();
  const regime = await env.DB.prepare("SELECT value FROM settings WHERE key='regime'").first<{ value: string }>();
  const dd = await env.DB.prepare("SELECT value FROM settings WHERE key='dd_halt'").first<{ value: string }>();
  const inj = await env.DB.prepare("SELECT ts, amount FROM mb_inject ORDER BY ts").all<{ ts: number; amount: number }>();
  const result = { bots, last_run: lastRun?.value || null, pair_pnl: pairPnl.results,
    regime: regime?.value || null, dd_halt: dd?.value === "1", injections: inj.results };
  statusCache.set(ckey, { t: Date.now(), data: result });
  return result;
}

// --- SAATLIK OTOMATIK DENETIM ---
// Tutarlilik kontrolleri yapar, buldugu hatalari otomatik duzeltir,
// her duzeltmeyi Telegram'a bildirir. Saatte bir calisir (settings.last_audit).
export async function auditBot(env: BotEnv): Promise<string> {
  await ensureTables(env.DB);
  // saatte bir: son denetim 50 dakikadan yeniyse atla
  const last = await env.DB.prepare("SELECT value FROM settings WHERE key='last_audit'").first<{ value: string }>();
  if (last?.value && Date.now() - new Date(last.value).getTime() < 50 * 60 * 1000) return "audit: skip";
  await env.DB.prepare("INSERT INTO settings (key,value) VALUES('last_audit',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(new Date().toISOString()).run();

  const fixes: string[] = [];
  const flatPos = (bot: string, pair: string): PosRow =>
    ({ bot, pair, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, last_ts: 0, last_price: 0, peak_price: 0 });

  // 1) cuzdan saglik kontrolu: NaN/negatif → 0'a cek (bot durur, alarm verir)
  const walRows = await env.DB.prepare("SELECT bot, balance FROM mb_wallet").all<{ bot: string; balance: number }>();
  for (const w of walRows.results) {
    if (!isFinite(w.balance) || w.balance < 0) {
      await setWallet(env.DB, w.bot, 0);
      fixes.push(`cuzdan ${w.bot}: ${w.balance} → 0`);
    }
  }

  // 2) pozisyon butunlugu
  const posRows = await env.DB.prepare("SELECT * FROM mb_positions").all<PosRow>();
  const posMap = new Map<string, PosRow>();
  for (const r of posRows.results) posMap.set(`${r.bot}|${r.pair}`, r);
  const walMap = new Map<string, number>();
  for (const w of walRows.results) walMap.set(w.bot, isFinite(w.balance) && w.balance >= 0 ? w.balance : 0);

  for (const r of posRows.results) {
    let bad = false;
    if (r.position !== "long" && r.position !== "short" && r.position !== "flat") bad = true;
    if ((r.position === "long" || r.position === "short") && (r.amount <= 0 || r.entry_price <= 0)) bad = true;
    if (r.position === "long" && r.entry_price > 0 && r.peak_price < r.entry_price) {
      r.peak_price = r.entry_price; bad = true;
    }
    if (r.position === "short" && r.entry_price > 0 && (r.peak_price <= 0 || r.peak_price > r.entry_price)) {
      r.peak_price = r.entry_price; bad = true;
    }
    if (bad) {
      const wasOpen = r.position === "long" || r.position === "short";
      const ns = { ...r, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, peak_price: 0 };
      posMap.set(`${r.bot}|${r.pair}`, ns);
      await savePos(env.DB, ns);
      if (wasOpen) fixes.push(`bozuk pozisyon kapatildi: ${r.bot}/${r.pair} (${r.position})`);
    }
  }

  // 3) MAX_POS asimi: bot basina max 5 acik pozisyon — fazlalari son fiyattan kapat
  for (const dir of ["long", "short"] as const) {
    const byBot = new Map<string, PosRow[]>();
    for (const r of posMap.values()) {
      if (r.position !== dir) continue;
      if (!byBot.has(r.bot)) byBot.set(r.bot, []);
      byBot.get(r.bot)!.push(r);
    }
    for (const [bot, arr] of byBot) {
      if (arr.length <= MAX_POS) continue;
      arr.sort((a, b) => a.last_ts - b.last_ts); // en eski once kapansin
      const extras = arr.slice(0, arr.length - MAX_POS);
      for (const r of extras) {
        const px = r.last_price > 0 ? r.last_price : r.entry_price;
        let pnl = 0, credit = 0;
        if (dir === "long") {
          credit = r.amount * px * (1 - FEE);
          pnl = credit - r.entry_cost;
        } else {
          const net = r.amount * (r.entry_price - px) * (1 - FEE);
          pnl = net - r.entry_cost * FEE;
          credit = r.entry_cost + net;
        }
        walMap.set(bot, (walMap.get(bot) ?? 0) + credit);
        await setWallet(env.DB, bot, walMap.get(bot)!);
        const ns = { ...r, position: "flat", entry_price: 0, amount: 0, entry_cost: 0, peak_price: 0, cooldown_until: Date.now() + 8 * 3600 * 1000, entry_ts: 0 };
        posMap.set(`${r.bot}|${r.pair}`, ns);
        await savePos(env.DB, ns);
        await env.DB.prepare("INSERT INTO mb_trades (bot, pair, side, price, amount, pnl, ts, entry_price, regime) VALUES (?,?,?,?,?,?,?,?,?)")
          .bind(r.bot, r.pair, dir === "long" ? "SELL" : "COVER", px, r.amount, pnl, Date.now(), r.entry_price, "audit").run();
        fixes.push(`MAX_POS: ${bot}/${r.pair} (${dir}) otomatik kapatildi pnl=${pnl.toFixed(2)}`);
      }
    }
  }

  // 4) grid butunlugu: coin>0 ama cost<=0 → sifirla; flat ama maliyet kalmis → temizle
  const gridRows = await env.DB.prepare("SELECT * FROM mb_grid").all<any>();
  for (const g of gridRows.results) {
    if (g.coin > 0 && g.cost <= 0) {
      await env.DB.prepare("UPDATE mb_grid SET coin=0, buy_price=0, cost=0 WHERE bot=? AND pair=?")
        .bind(g.bot, g.pair).run();
      fixes.push(`grid sifirlandi: ${g.bot}/${g.pair}`);
    } else if (g.coin <= 0 && (g.buy_price !== 0 || g.cost !== 0)) {
      await env.DB.prepare("UPDATE mb_grid SET buy_price=0, cost=0 WHERE bot=? AND pair=?")
        .bind(g.bot, g.pair).run();
      fixes.push(`grid kalinti temizlendi: ${g.bot}/${g.pair}`);
    }
  }

  // 5) settings butunlugu: kritik anahtarlar yoksa varsayilan yaz
  for (const [k, v] of [["regime", "bear"], ["dd_halt", "0"], ["peak_eq", "0"]] as const) {
    const cur = await env.DB.prepare("SELECT value FROM settings WHERE key=?").bind(k).first<{ value: string }>();
    if (!cur) {
      await env.DB.prepare("INSERT INTO settings (key,value) VALUES(?,?)").bind(k, v).run();
      fixes.push(`settings.${k} olusturuldu`);
    }
  }
  // bot takilmasi: son calisma 2 saatten eskiyse uyari
  const lr = await env.DB.prepare("SELECT value FROM settings WHERE key='last_run'").first<{ value: string }>();
  if (lr?.value && Date.now() - new Date(lr.value).getTime() > 2 * 3600 * 1000) {
    fixes.push(`UYARI: son bot calismasi ${lr.value} — 2 saatten eski`);
  }

  // 6) eski kline cache temizligi (3 gunden eski)
  const stale = await env.DB.prepare("DELETE FROM klines_cache WHERE last_ts < ?")
    .bind(Date.now() - 3 * 24 * 3600 * 1000).run();
  if ((stale.meta?.changes ?? 0) > 0) fixes.push(`${stale.meta.changes} eski kline cache silindi`);

  // 7) kacan firsat analizi: 20s+ onceki miss'leri guncel fiyatla degerlendir
  //    ret>0 → kacan firsat (keşke girseydik), ret<0 → dogru karardi
  try {
    const misses = await env.DB.prepare(
      "SELECT id, pair, side, price FROM mb_miss WHERE resolved=0 AND ts < ? AND ts > ? LIMIT 300"
    ).bind(Date.now() - 20 * 3600 * 1000, Date.now() - 7 * 24 * 3600 * 1000).all<any>();
    let resolved = 0;
    for (const m of misses.results) {
      const ck = await env.DB.prepare("SELECT payload FROM klines_cache WHERE pair=?").bind(m.pair)
        .first<{ payload: string }>();
      if (!ck) continue;
      try {
        const cs = JSON.parse(ck.payload) as Candle[];
        const px = cs[cs.length - 1]?.c;
        if (!px) continue;
        const ret = m.side === "short" ? (m.price - px) / m.price : (px - m.price) / m.price;
        await env.DB.prepare("UPDATE mb_miss SET resolved=1, ret=? WHERE id=?").bind(ret, m.id).run();
        resolved++;
      } catch {}
    }
    if (resolved) fixes.push(`${resolved} kacan firsat degerlendirildi`);
  } catch {}

  if (fixes.length) {
    await tg(env, `🔧 DENETIM: ${fixes.length} düzeltme\n` + fixes.slice(0, 10).join("\n"));
    return `audit: ${fixes.length} fix — ` + fixes.slice(0, 5).join(" | ");
  }
  return "audit: temiz";
}

// --- GUNLUK TELEGRAM RAPORU (UTC 00:00 civari, gunde 1 kez) ---
export async function dailyReport(env: BotEnv): Promise<string> {
  await ensureTables(env.DB);
  const today = new Date().toISOString().slice(0, 10);
  const last = await env.DB.prepare("SELECT value FROM settings WHERE key='last_daily'").first<{ value: string }>();
  if (last?.value === today) return "daily: skip";
  await env.DB.prepare("INSERT INTO settings (key,value) VALUES('last_daily',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(today).run();

  const since = Date.now() - 24 * 3600 * 1000;
  const tr = await env.DB.prepare(
    "SELECT bot, side, pnl, pair FROM mb_trades WHERE ts > ?"
  ).bind(since).all<{ bot: string; side: string; pnl: number; pair: string }>();

  let n = 0, closed = 0, pnl = 0;
  const byBot = new Map<string, number>();
  for (const t of tr.results) {
    n++;
    if (t.side === "SELL" || t.side === "COVER") { closed++; pnl += t.pnl || 0; }
    byBot.set(t.bot, (byBot.get(t.bot) ?? 0) + (t.pnl || 0));
  }
  const ranked = [...byBot.entries()].sort((a, b) => b[1] - a[1]);
  const best = ranked[0], worst = ranked[ranked.length - 1];

  // karantinadaki botlar (son 30 kapali islemde negatif)
  const quar: string[] = [];
  try {
    const rows = await env.DB.prepare(
      "SELECT bot, pnl FROM mb_trades WHERE side IN ('SELL','COVER') AND pnl != 0 ORDER BY ts DESC LIMIT 20000"
    ).all<{ bot: string; pnl: number }>();
    const cnt = new Map<string, number>(), sum = new Map<string, number>();
    for (const r of rows.results) {
      const c = cnt.get(r.bot) ?? 0;
      if (c >= 30) continue;
      cnt.set(r.bot, c + 1);
      sum.set(r.bot, (sum.get(r.bot) ?? 0) + r.pnl);
    }
    for (const [b, nn] of cnt) if (nn >= 15 && (sum.get(b) ?? 0) < 0) quar.push(b);
  } catch {}

  // kacan firsatlar: neden bazinda ortalama getiri (7 gun)
  const missRows = await env.DB.prepare(
    "SELECT reason, ret FROM mb_miss WHERE resolved=1 AND ts > ?"
  ).bind(Date.now() - 7 * 24 * 3600 * 1000).all<{ reason: string; ret: number }>();
  const byReason = new Map<string, { n: number; sum: number; pos: number }>();
  for (const m of missRows.results) {
    const r = byReason.get(m.reason) ?? { n: 0, sum: 0, pos: 0 };
    r.n++; r.sum += m.ret; if (m.ret > 0) r.pos++;
    byReason.set(m.reason, r);
  }

  const regime = await env.DB.prepare("SELECT value FROM settings WHERE key='regime'").first<{ value: string }>();
  const dd = await env.DB.prepare("SELECT value FROM settings WHERE key='dd_halt'").first<{ value: string }>();

  const lines: string[] = [`📊 GÜNLÜK RAPOR — ${today}`];
  lines.push(`İşlem: ${n} (${closed} kapanış) · PnL: ${pnl >= 0 ? "+" : ""}${pnl.toFixed(2)} USDT`);
  if (best) lines.push(`En iyi: ${best[0]} ${best[1] >= 0 ? "+" : ""}${best[1].toFixed(2)}`);
  if (worst && worst !== best) lines.push(`En kötü: ${worst[0]} ${worst[1] >= 0 ? "+" : ""}${worst[1].toFixed(2)}`);
  lines.push(`Rejim: ${regime?.value === "bull" ? "🐂 bull" : "🐻 bear"} · DD: ${dd?.value === "1" ? "🛑 aktif" : "normal"}`);
  if (quar.length) lines.push(`Karantina: ${quar.slice(0, 8).join(", ")}${quar.length > 8 ? ` +${quar.length - 8}` : ""}`);
  if (byReason.size) {
    lines.push("Kaçan fırsatlar (7g):");
    for (const [reason, r] of [...byReason.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 5)) {
      const avg = (r.sum / r.n) * 100;
      lines.push(`  ${reason}: ${r.n} miss, ort. ${avg >= 0 ? "+" : ""}${avg.toFixed(1)}% → ${avg > 2 ? "fırsat kaçtı" : avg < -2 ? "doğru karardı" : "nötr"}`);
    }
  }
  const msg = lines.join("\n");
  await tg(env, msg);
  return `daily: ${n} islem, pnl=${pnl.toFixed(2)}, miss=${missRows.results.length}`;
}

// --- HAFTALIK TELEGRAM RAPORU (Pazar 11:00 TRT = 08:00 UTC, haftada 1 kez) ---
export async function weeklyReport(env: BotEnv): Promise<string> {
  await ensureTables(env.DB);
  const nowD = new Date();
  if (nowD.getUTCDay() !== 0 || nowD.getUTCHours() !== 8) return "weekly: skip";
  const key = nowD.toISOString().slice(0, 10);
  const last = await env.DB.prepare("SELECT value FROM settings WHERE key='last_weekly'").first<{ value: string }>();
  if (last?.value === key) return "weekly: skip";
  await env.DB.prepare("INSERT INTO settings (key,value) VALUES('last_weekly',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(key).run();

  const since = Date.now() - 7 * 24 * 3600 * 1000;
  const tr = await env.DB.prepare(
    "SELECT bot, ts, pnl FROM mb_trades WHERE ts > ? AND side IN ('SELL','COVER') AND pnl != 0"
  ).bind(since).all<{ bot: string; ts: number; pnl: number }>();

  // gun bazli en iyi bot + haftalik toplam
  const dayBest = new Map<string, { bot: string; pnl: number }>();
  const dayBot = new Map<string, Map<string, number>>();
  const wk = new Map<string, { pnl: number; n: number }>();
  let totalPnl = 0;
  for (const t of tr.results) {
    const d = new Date(t.ts).toISOString().slice(0, 10);
    if (!dayBot.has(d)) dayBot.set(d, new Map());
    const dm = dayBot.get(d)!;
    dm.set(t.bot, (dm.get(t.bot) ?? 0) + (t.pnl || 0));
    const w = wk.get(t.bot) ?? { pnl: 0, n: 0 };
    w.pnl += t.pnl || 0; w.n++;
    wk.set(t.bot, w);
    totalPnl += t.pnl || 0;
  }
  for (const [d, dm] of dayBot) {
    let best: { bot: string; pnl: number } | null = null;
    for (const [b, p] of dm) if (!best || p > best.pnl) best = { bot: b, pnl: p };
    if (best) dayBest.set(d, best);
  }
  const bestCount = new Map<string, number>();
  for (const b of dayBest.values()) bestCount.set(b.bot, (bestCount.get(b.bot) ?? 0) + 1);

  const labelOf = new Map<string, string>();
  for (const s of STRATEGIES) labelOf.set(s.name, s.label);
  for (const s of SHORT_BASE) labelOf.set(s.name, s.label);
  for (const g of GRID_BOTS) labelOf.set(g.name, g.label);
  for (const v of VARIANTS) labelOf.set(v.name, v.label);
  const nm = (b: string) => labelOf.get(b) ?? b;

  const sgn = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
  const lines: string[] = [`📅 HAFTA RAPORU — ${key}`];
  lines.push(`Kapanış: ${tr.results.length} işlem · PnL: ${sgn(totalPnl)} USDT`);
  if (bestCount.size) {
    lines.push("", "🏆 Günün birincisi:");
    for (const [b, c] of [...bestCount.entries()].sort((a, b2) => b2[1] - a[1]).slice(0, 5))
      lines.push(`  ${nm(b)} — ${c} gün`);
  }
  const top5 = [...wk.entries()].sort((a, b) => b[1].pnl - a[1].pnl).slice(0, 5);
  if (top5.length) {
    lines.push("", "💰 Haftalık PnL — İlk 5:");
    top5.forEach(([b, w], i) => lines.push(`  ${i + 1}. ${nm(b)}  ${sgn(w.pnl)} USDT  (${w.n} işlem)`));
  }
  const msg = lines.join("\n");
  await tg(env, msg);
  return `weekly: ${tr.results.length} kapanis, pnl=${totalPnl.toFixed(2)}`;
}
