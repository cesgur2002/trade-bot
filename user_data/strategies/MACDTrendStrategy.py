# pragma pylint: disable=missing-docstring, invalid-name, pointless-string-statement
# flake8: noqa: F401
# isort: skip_file
import numpy as np
import pandas as pd
from datetime import datetime, timedelta, timezone
from pandas import DataFrame
from typing import Optional, Union

from freqtrade.strategy import IStrategy, IntParameter, RealParameter
import talib.abstract as ta


class MACDTrendStrategy(IStrategy):
    """MACD momentum: macd > signal ve yukselirken al, asagidarken cik."""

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

    fast = IntParameter(low=8, high=20, default=12, space="buy", optimize=True)
    slow = IntParameter(low=20, high=40, default=26, space="buy", optimize=True)
    sig = IntParameter(low=5, high=12, default=9, space="buy", optimize=True)
    ema_trend = IntParameter(low=100, high=400, default=200, space="buy", optimize=True)
    startup_candle_count: int = 300

    order_types = {"entry": "limit", "exit": "limit", "stoploss": "market", "stoploss_on_exchange": False}
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        macd = ta.MACD(dataframe, fastperiod=self.fast.value, slowperiod=self.slow.value, signalperiod=self.sig.value)
        dataframe["macd"] = macd["macd"]
        dataframe["macdsignal"] = macd["macdsignal"]
        dataframe["macdhist"] = macd["macdhist"]
        dataframe["ema_trend"] = ta.EMA(dataframe, timeperiod=self.ema_trend.value)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["macdhist"] > 0)
            & (dataframe["macdhist"] > dataframe["macdhist"].shift(1))
            & (dataframe["close"] > dataframe["ema_trend"]),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["macdhist"] < 0),
            "exit_long",
        ] = 1
        return dataframe
