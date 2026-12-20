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


class TrendFollowStrategy(IStrategy):
    """
    Trend-following / breakout strategy.
    Long entry on upward breakout with momentum confirmation:
      - close breaks above N-candle high
      - EMA fast > EMA slow (uptrend)
      - volume above average
      - RSI in momentum zone (not overbought extreme)
    Exits on trend break or ROI/stoploss/trailing.
    """

    INTERFACE_VERSION = 3
    can_short: bool = False

    minimal_roi = {
        "0": 0.08,
        "60": 0.04,
        "120": 0.02,
        "240": 0.01,
    }

    stoploss = -0.06
    trailing_stop = True
    trailing_stop_positive = 0.015
    trailing_stop_positive_offset = 0.03
    trailing_only_offset_is_reached = True

    timeframe = "5m"
    process_only_new_candles = True

    use_exit_signal = True
    exit_profit_only = False
    ignore_roi_if_entry_signal = False

    # Hyperoptable parameters
    breakout_period = IntParameter(low=12, high=96, default=48, space="buy", optimize=True)
    ema_fast = IntParameter(low=10, high=50, default=20, space="buy", optimize=True)
    ema_slow = IntParameter(low=50, high=200, default=100, space="buy", optimize=True)
    rsi_min = IntParameter(low=40, high=60, default=50, space="buy", optimize=True)
    rsi_max = IntParameter(low=65, high=85, default=75, space="buy", optimize=True)
    vol_mult = RealParameter(low=0.8, high=2.5, default=1.2, space="buy", optimize=True)
    exit_ema = IntParameter(low=20, high=100, default=50, space="sell", optimize=True)

    startup_candle_count: int = 250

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
        dataframe["rsi"] = ta.RSI(dataframe, timeperiod=14)
        dataframe["ema_fast"] = ta.EMA(dataframe, timeperiod=self.ema_fast.value)
        dataframe["ema_slow"] = ta.EMA(dataframe, timeperiod=self.ema_slow.value)
        dataframe["exit_ema"] = ta.EMA(dataframe, timeperiod=self.exit_ema.value)
        dataframe["breakout_high"] = dataframe["high"].rolling(self.breakout_period.value).max().shift(1)
        dataframe["volume_mean"] = dataframe["volume"].rolling(20).mean()
        return dataframe

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
                (dataframe["close"] > dataframe["breakout_high"])
                & (dataframe["ema_fast"] > dataframe["ema_slow"])
                & (dataframe["rsi"] > self.rsi_min.value)
                & (dataframe["rsi"] < self.rsi_max.value)
                & (dataframe["volume"] > dataframe["volume_mean"] * self.vol_mult.value)
            ),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (
                (dataframe["close"] < dataframe["exit_ema"])
                | (dataframe["ema_fast"] < dataframe["ema_slow"])
            ),
            "exit_long",
        ] = 1
        return dataframe
