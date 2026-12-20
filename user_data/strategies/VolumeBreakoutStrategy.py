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


class VolumeBreakoutStrategy(IStrategy):
    """Hacim + fiyat kirilimi: yuksek hacimle N-periyot tepesini asinca al."""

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

    high_len = IntParameter(low=10, high=60, default=20, space="buy", optimize=True)
    low_len = IntParameter(low=5, high=40, default=10, space="buy", optimize=True)
    vol_len = IntParameter(low=10, high=50, default=20, space="buy", optimize=True)
    vol_mult = RealParameter(low=1.2, high=3.0, default=1.5, space="buy", optimize=True)
    startup_candle_count: int = 100

    order_types = {"entry": "limit", "exit": "limit", "stoploss": "market", "stoploss_on_exchange": False}
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["dc_upper"] = ta.MAX(dataframe["high"], timeperiod=self.high_len.value)
        dataframe["dc_lower"] = ta.MIN(dataframe["low"], timeperiod=self.low_len.value)
        dataframe["vol_avg"] = dataframe["volume"].rolling(self.vol_len.value).mean()
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["dc_upper"].shift(1))
            & (dataframe["volume"] > self.vol_mult.value * dataframe["vol_avg"]),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] < dataframe["dc_lower"].shift(1)),
            "exit_long",
        ] = 1
        return dataframe
