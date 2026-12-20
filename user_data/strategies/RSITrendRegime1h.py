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


class RSITrendRegime1hStrategy(IStrategy):
    """RSITrend + piyasa rejim filtresi: BTC kendi EMA200 ustundeyken islem ac."""

    INTERFACE_VERSION = 3
    can_short: bool = False

    minimal_roi = {"0": 100.0}
    stoploss = -0.10
    trailing_stop = False

    timeframe = "1h"
    process_only_new_candles = True

    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False

    ema_trend = IntParameter(low=100, high=400, default=200, space="buy", optimize=True)
    rsi_len = IntParameter(low=7, high=21, default=14, space="buy", optimize=True)
    rsi_entry = IntParameter(low=45, high=60, default=50, space="buy", optimize=True)
    rsi_exit = IntParameter(low=30, high=50, default=45, space="buy", optimize=True)
    btc_ema = IntParameter(low=100, high=400, default=200, space="buy", optimize=True)
    startup_candle_count: int = 300

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    @informative("1h", "BTC/USDT", fmt="btc_{column}")
    def populate_indicators_btc_4h(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema"] = ta.EMA(dataframe, timeperiod=self.btc_ema.value)
        return dataframe

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema_trend"] = ta.EMA(dataframe, timeperiod=self.ema_trend.value)
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=self.rsi_len.value)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["ema_trend"])
            & (dataframe["rsi"] > self.rsi_entry.value)
            & (dataframe["rsi"].shift(1) <= self.rsi_entry.value)
            & (dataframe["btc_close"] > dataframe["btc_ema"]),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["rsi"] < self.rsi_exit.value)
            | (dataframe["close"] < dataframe["ema_trend"])
            | (dataframe["btc_close"] < dataframe["btc_ema"]),
            "exit_long",
        ] = 1
        return dataframe
