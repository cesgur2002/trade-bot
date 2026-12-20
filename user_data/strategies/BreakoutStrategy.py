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


class BreakoutStrategy(IStrategy):
    """Donchian breakout: N-periyot en yuksegi kirinca al, M-periyot en dusukte cik."""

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

    entry_len = IntParameter(low=10, high=60, default=20, space="buy", optimize=True)
    exit_len = IntParameter(low=5, high=40, default=10, space="buy", optimize=True)
    ema_trend = IntParameter(low=100, high=400, default=200, space="buy", optimize=True)
    startup_candle_count: int = 300

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["dc_upper"] = ta.MAX(dataframe["high"], timeperiod=self.entry_len.value)
        dataframe["dc_lower"] = ta.MIN(dataframe["low"], timeperiod=self.exit_len.value)
        dataframe["ema_trend"] = ta.EMA(dataframe, timeperiod=self.ema_trend.value)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["dc_upper"].shift(1))
            & (dataframe["close"] > dataframe["ema_trend"]),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] < dataframe["dc_lower"].shift(1))
            | (dataframe["close"] < dataframe["ema_trend"]),
            "exit_long",
        ] = 1
        return dataframe
