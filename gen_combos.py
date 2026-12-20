# -*- coding: utf-8 -*-
"""26 kombinasyon stratejisi icin freqtrade dosyasi uretir (worker bot ile ayni mantik)."""
import itertools, os

OUT = os.path.join(os.path.dirname(__file__), "user_data", "strategies")

TEMPLATE = '''# pragma pylint: disable=missing-docstring, invalid-name, pointless-string-statement
# flake8: noqa: F401
# isort: skip_file
import numpy as np
import pandas as pd
from pandas import DataFrame
from freqtrade.strategy import IStrategy, IntParameter, informative
import talib.abstract as ta


class {cls}(IStrategy):
    """Combo bot: {members_str} — cogululuk oylamasi (esik={th})."""

    INTERFACE_VERSION = 3
    can_short: bool = False
    minimal_roi = {{"0": 100.0}}
    stoploss = -0.10
    trailing_stop = False
    timeframe = "4h"
    process_only_new_candles = True
    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False
    startup_candle_count: int = 300

    order_types = {{"entry": "limit", "exit": "limit", "stoploss": "market", "stoploss_on_exchange": False}}
    order_time_in_force = {{"entry": "GTC", "exit": "GTC"}}

    MEMBERS = {members}

    @informative("4h", "BTC/USDT", fmt="btc_{{column}}")
    def populate_indicators_btc_4h(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema"] = ta.EMA(dataframe, timeperiod=200)
        return dataframe

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        df = dataframe
        df["ema20"] = ta.EMA(df, timeperiod=20)
        df["ema50"] = ta.EMA(df, timeperiod=50)
        df["ema200"] = ta.EMA(df, timeperiod=200)
        df["rsi"] = ta.RSI(df, timeperiod=14)
        df["atr"] = ta.ATR(df, timeperiod=14)
        df["dc_upper"] = df["high"].rolling(20).max().shift(1)
        df["dc_lower"] = df["low"].rolling(10).min().shift(1)
        df["band"] = df["ema20"] + 2.0 * df["atr"]
        df["regime"] = (df["btc_close"] > df["btc_ema"]).astype(int)

        # --- 5 temel stratejinin enter/exit kosullari (worker ile ayni) ---
        # e1: RSITrend | x1: cikis kosulu
        df["e1"] = (df["regime"] == 1) & (df["close"] > df["ema200"]) & (df["rsi"] > 50) & (df["rsi"].shift(1) <= 50)
        df["x1"] = (df["rsi"] < 45) | (df["close"] < df["ema200"]) | (df["regime"] == 0)
        # e2: EMA50x200 cross | x2: cross down
        df["e2"] = (df["ema50"] > df["ema200"]) & (df["ema50"].shift(1) <= df["ema200"].shift(1))
        df["x2"] = (df["ema50"] < df["ema200"]) & (df["ema50"].shift(1) >= df["ema200"].shift(1))
        # e3: Donchian | x3
        df["e3"] = (df["close"] > df["dc_upper"]) & (df["close"] > df["ema200"])
        df["x3"] = (df["close"] < df["dc_lower"]) | (df["close"] < df["ema200"])
        # e4: Keltner | x4
        df["e4"] = (df["close"] > df["band"]) & (df["close"] > df["band"].shift(1))
        df["x4"] = df["close"] < df["ema20"]
        # e5: 1+2+3'un 2/3 oylamasi (raw kosullar uzerinden)
        b123 = df[["e1", "e2", "e3"]].astype(int).sum(axis=1)
        x123 = df[["x1", "x2", "x3"]].astype(int).sum(axis=1)
        df["e5"] = (b123 >= 2) & (b123.shift(1).fillna(0) < 2)
        df["x5"] = (x123 >= 2) & (x123.shift(1).fillna(0) < 2)
        return df

    def _votes(self, df: DataFrame, prefix: str):
        cols = [prefix + str(m) for m in self.MEMBERS]
        return df[cols].astype(int).sum(axis=1)

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        votes = self._votes(dataframe, "e")
        th = {th}
        dataframe.loc[(votes >= th) & (votes.shift(1).fillna(0) < th), "enter_long"] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        votes = self._votes(dataframe, "x")
        th = {th}
        dataframe.loc[(votes >= th) & (votes.shift(1).fillna(0) < th), "exit_long"] = 1
        return dataframe
'''

NAMES = {
    1: "RSITrend", 2: "EMA50x200", 3: "Donchian", 4: "Keltner", 5: "Ens3",
}

count = 0
for r in range(2, 6):
    for combo in itertools.combinations(range(1, 6), r):
        count += 1
        cls = "Combo" + "".join(str(m) for m in combo) + "Strategy"
        fname = f"Combo_{''.join(str(m) for m in combo)}.py"
        th = r // 2 + 1
        members_str = " + ".join(NAMES[m] for m in combo)
        code = TEMPLATE.format(cls=cls, members_str=members_str, members=list(combo), th=th)
        # kucuk temizlik: _votes cagrisi iki kez hesapliyor, kabul edilebilir
        with open(os.path.join(OUT, fname), "w", encoding="utf-8") as f:
            f.write(code)
        print(f"{count:2d}. {fname} -> {cls}  uyeler={combo} esik={th}")
print("toplam", count)
