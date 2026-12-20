# pragma pylint: disable=missing-docstring, invalid-name, pointless-string-statement
# flake8: noqa: F401
# isort: skip_file
import numpy as np
import pandas as pd
from datetime import datetime, timedelta, timezone
from pandas import DataFrame
from typing import Optional, Union

from freqtrade.strategy import (
    IStrategy,
    Trade,
    Order,
    PairLocks,
    informative,
    IntParameter,
    RealParameter,
    DecimalParameter,
    timeframe_to_minutes,
    timeframe_to_next_date,
    timeframe_to_prev_date,
    merge_informative_pair,
    stoploss_from_absolute,
    stoploss_from_open,
)

import talib.abstract as ta


class EnsembleStrategy(IStrategy):
    """3 stratejinin 2/3 oylamasi: rsitrend + crossema + breakout.
    En az 2 strateji long derse gir, 2 strateji cikis derse cik."""

    INTERFACE_VERSION = 3
    can_short: bool = False

    minimal_roi = {"0": 100.0}
    stoploss = -0.10
    trailing_stop = False

    timeframe = "4h"
    process_only_new_candles = True

    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False

    ema_trend = IntParameter(low=100, high=400, default=200, space="buy", optimize=True)
    ema_fast = IntParameter(low=20, high=150, default=50, space="buy", optimize=True)
    rsi_len = IntParameter(low=7, high=21, default=14, space="buy", optimize=True)
    rsi_entry = IntParameter(low=45, high=60, default=50, space="buy", optimize=True)
    rsi_exit = IntParameter(low=30, high=50, default=45, space="buy", optimize=True)
    dc_entry = IntParameter(low=10, high=60, default=20, space="buy", optimize=True)
    dc_exit = IntParameter(low=5, high=40, default=10, space="buy", optimize=True)
    startup_candle_count: int = 300

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    @informative("4h", "BTC/USDT", fmt="btc_{column}")
    def populate_indicators_btc_4h(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema"] = ta.EMA(dataframe, timeperiod=200)
        return dataframe

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        df = dataframe
        df["ema_trend"] = ta.EMA(df, timeperiod=self.ema_trend.value)
        df["ema_fast"] = ta.EMA(df, timeperiod=self.ema_fast.value)
        df["rsi"] = ta.RSI(df, timeperiod=self.rsi_len.value)
        df["dc_upper"] = ta.MAX(df["high"], timeperiod=self.dc_entry.value)
        df["dc_lower"] = ta.MIN(df["low"], timeperiod=self.dc_exit.value)
        df["btc_regime"] = (df["btc_close"] > df["btc_ema"]).astype(int)
        return df

    def _signals(self, df: DataFrame) -> DataFrame:
        # --- sinyal 1: RSITrend (rejimli) ---
        df["s1_buy"] = (
            (df["close"] > df["ema_trend"])
            & (df["rsi"] > self.rsi_entry.value)
            & (df["rsi"].shift(1) <= self.rsi_entry.value)
            & (df["btc_regime"] == 1)
        )
        df["s1_exit"] = (
            (df["rsi"] < self.rsi_exit.value)
            | (df["close"] < df["ema_trend"])
            | (df["btc_regime"] == 0)
        )
        # --- sinyal 2: EMA cross ---
        df["s2_buy"] = (
            (df["ema_fast"] > df["ema_trend"])
            & (df["ema_fast"].shift(1) <= df["ema_trend"].shift(1))
        )
        df["s2_exit"] = (
            (df["ema_fast"] < df["ema_trend"])
            & (df["ema_fast"].shift(1) >= df["ema_trend"].shift(1))
        )
        # --- sinyal 3: Donchian breakout ---
        df["s3_buy"] = (
            (df["close"] > df["dc_upper"].shift(1))
            & (df["close"] > df["ema_trend"])
        )
        df["s3_exit"] = (
            (df["close"] < df["dc_lower"].shift(1))
            | (df["close"] < df["ema_trend"])
        )
        # --- 2/3 oylama ---
        buy_cols = ["s1_buy", "s2_buy", "s3_buy"]
        exit_cols = ["s1_exit", "s2_exit", "s3_exit"]
        df["buy_votes"] = df[buy_cols].astype(int).sum(axis=1)
        df["exit_votes"] = df[exit_cols].astype(int).sum(axis=1)
        # giris: bu mumda en az 2 AL, onceki mumda 1'den azdi (cross benzeri tekrar onleme)
        df["prev_buy_votes"] = df["buy_votes"].shift(1).fillna(0)
        df["prev_exit_votes"] = df["exit_votes"].shift(1).fillna(0)
        return df

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        df = self._signals(dataframe)
        df.loc[
            (df["buy_votes"] >= 2) & (df["prev_buy_votes"] < 2),
            "enter_long",
        ] = 1
        return df

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        df = self._signals(dataframe)
        df.loc[
            (df["exit_votes"] >= 2) & (df["prev_exit_votes"] < 2),
            "exit_long",
        ] = 1
        return df
