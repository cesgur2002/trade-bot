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


class TrendHoldStrategy(IStrategy):
    """
    Basit trend filtresi: fiyat EMA200 ustundeyse long, altindaysa nakit.
    Karmasik sinyal yok — amac benchmark: "piyasayi tut, dusecekken cik".
    """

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

    ema_trend = IntParameter(low=50, high=400, default=200, space="buy", optimize=True)
    startup_candle_count: int = 300

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    @property
    def protections(self):
        return [
            {
                "method": "StoplossGuard",
                "lookback_period_candles": 192,
                "trade_limit": 4,
                "stop_duration_candles": 72,
                "required_profit": 0.0,
                "only_per_pair": False,
                "only_per_side": False,
            },
            {
                "method": "MaxDrawdown",
                "calculation_mode": "equity",
                "lookback_period_candles": 576,
                "trade_limit": 8,
                "stop_duration_candles": 144,
                "max_allowed_drawdown": 0.04,
            },
        ]

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["ema_trend"] = ta.EMA(dataframe, timeperiod=self.ema_trend.value)
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] > dataframe["ema_trend"])
            & (dataframe["close"].shift(1) <= dataframe["ema_trend"].shift(1)),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["close"] < dataframe["ema_trend"])
            & (dataframe["close"].shift(1) >= dataframe["ema_trend"].shift(1)),
            "exit_long",
        ] = 1
        return dataframe
