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
    BooleanParameter,
    CategoricalParameter,
    DecimalParameter,
    IntParameter,
    RealParameter,
    timeframe_to_minutes,
    timeframe_to_next_date,
    timeframe_to_prev_date,
    merge_informative_pair,
    stoploss_from_absolute,
    stoploss_from_open,
)

import talib.abstract as ta


class RSIMACDStrategy(IStrategy):
    """
    RSI mean-reversion + MACD trend filter strategy.
    Long entries when RSI is oversold inside an uptrend (close > EMA200),
    exits on RSI recovery or ROI/stoploss.
    """

    INTERFACE_VERSION = 3

    can_short: bool = False

    minimal_roi = {
        "0": 0.06,
        "30": 0.03,
        "60": 0.015,
        "120": 0.005,
    }

    stoploss = -0.05
    trailing_stop = True
    trailing_stop_positive = 0.01
    trailing_stop_positive_offset = 0.02
    trailing_only_offset_is_reached = True

    timeframe = "5m"

    process_only_new_candles = True

    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False

    # Hyperoptable parameters
    rsi_period = IntParameter(low=7, high=21, default=14, space="buy", optimize=True)
    rsi_entry = IntParameter(low=20, high=45, default=30, space="buy", optimize=True)
    rsi_exit = IntParameter(low=50, high=75, default=60, space="sell", optimize=True)
    ema_trend = IntParameter(low=100, high=300, default=200, space="buy", optimize=True)
    volume_mult = RealParameter(low=0.5, high=2.0, default=1.0, space="buy", optimize=True)

    # Risk guards: stop trading on stoploss streaks or account drawdown
    @property
    def protections(self):
        return [
            {
                "method": "StoplossGuard",
                "lookback_period_candles": 192,   # ~16 saat (5m)
                "trade_limit": 4,
                "stop_duration_candles": 72,      # ~6 saat mola
                "required_profit": 0.0,
                "only_per_pair": False,
                "only_per_side": False,
            },
            {
                "method": "MaxDrawdown",
                "calculation_mode": "equity",
                "lookback_period_candles": 576,   # ~48 saat
                "trade_limit": 8,
                "stop_duration_candles": 144,     # ~12 saat mola
                "max_allowed_drawdown": 0.04,     # %4 drawdown'da dur
            },
        ]

    startup_candle_count: int = 250

    order_types = {
        "entry": "limit",
        "exit": "limit",
        "stoploss": "market",
        "stoploss_on_exchange": False,
    }

    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=self.rsi_period.value)
        dataframe["ema_trend"] = ta.EMA(dataframe, timeperiod=self.ema_trend.value)
        macd = ta.MACD(dataframe, fastperiod=12, slowperiod=26, signalperiod=9)
        dataframe["macd"] = macd["macd"]
        dataframe["macdsignal"] = macd["macdsignal"]
        dataframe["macdhist"] = macd["macdhist"]
        dataframe["volume_mean"] = dataframe["volume"].rolling(window=20).mean()
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
                (dataframe["rsi"] < self.rsi_entry.value)
                & (dataframe["rsi"] > dataframe["rsi"].shift(1))
                & (dataframe["close"] > dataframe["ema_trend"])
            ),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["rsi"] > self.rsi_exit.value),
            "exit_long",
        ] = 1
        return dataframe
