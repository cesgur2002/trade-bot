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


class BBReversionStrategy(IStrategy):
    """Bollinger mean-reversion: alt banda dusunce al, orta banda donunce sat.
    Sadece yatay piyasa icin — trend ustu pair'lerde calismaz."""

    INTERFACE_VERSION = 3
    can_short: bool = False

    minimal_roi = {"0": 100.0}
    stoploss = -0.08
    trailing_stop = False

    timeframe = "4h"
    process_only_new_candles = True

    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False

    bb_len = IntParameter(low=15, high=30, default=20, space="buy", optimize=True)
    bb_std = RealParameter(low=1.5, high=3.0, default=2.0, space="buy", optimize=True)
    rsi_len = IntParameter(low=7, high=21, default=14, space="buy", optimize=True)
    startup_candle_count: int = 100

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["bb_mid"] = ta.SMA(dataframe, timeperiod=self.bb_len.value)
        stdev = dataframe["close"].rolling(self.bb_len.value).std()
        dataframe["bb_lower"] = dataframe["bb_mid"] - self.bb_std.value * stdev
        dataframe["bb_upper"] = dataframe["bb_mid"] + self.bb_std.value * stdev
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=self.rsi_len.value)
        # trend filtresi: |close - ema50| / close < %10 ise "yatay" say
        dataframe["ema50"] = ta.EMA(dataframe, timeperiod=50)
        dataframe["range_ok"] = (dataframe["close"] - dataframe["ema50"]).abs() / dataframe["close"] < 0.10
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] < dataframe["bb_lower"])
            & (dataframe["rsi"] < 35)
            & (dataframe["range_ok"]),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["bb_mid"])
            | (dataframe["close"] > dataframe["bb_upper"] * 0.98),
            "exit_long",
        ] = 1
        return dataframe
