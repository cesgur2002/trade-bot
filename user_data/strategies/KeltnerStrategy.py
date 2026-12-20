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


class KeltnerStrategy(IStrategy):
    """Volatilite breakout: fiyat EMA + k*ATR bandini kirinca al."""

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

    ema_len = IntParameter(low=10, high=50, default=20, space="buy", optimize=True)
    atr_len = IntParameter(low=7, high=21, default=14, space="buy", optimize=True)
    atr_mult = RealParameter(low=1.0, high=3.0, default=2.0, space="buy", optimize=True)
    startup_candle_count: int = 100

    order_types = {"entry": "limit", "exit": "limit", "stoploss": "market", "stoploss_on_exchange": False}
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema"] = ta.EMA(dataframe, timeperiod=self.ema_len.value)
        dataframe["atr"] = ta.ATR(dataframe, timeperiod=self.atr_len.value)
        dataframe["kc_upper"] = dataframe["ema"] + self.atr_mult.value * dataframe["atr"]
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["kc_upper"])
            & (dataframe["close"] > dataframe["kc_upper"].shift(1)),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] < dataframe["ema"]),
            "exit_long",
        ] = 1
        return dataframe
