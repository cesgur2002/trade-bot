# pragma pylint: disable=missing-docstring, invalid-name, pointless-string-statement
# flake8: noqa: F401
# isort: skip_file
import numpy as np
import pandas as pd
from pandas import DataFrame
from freqtrade.strategy import IStrategy, IntParameter, RealParameter
import talib.abstract as ta


class SupertrendStrategy(IStrategy):
    """Supertrend: ATR tabanli trailing trend cizgisi. Cizgi altindan yukari
    kirilinca long, asagi kirilinca cik."""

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

    atr_len = IntParameter(low=7, high=21, default=10, space="buy", optimize=True)
    mult = RealParameter(low=1.5, high=4.0, default=3.0, space="buy", optimize=True)
    startup_candle_count: int = 100

    order_types = {"entry": "limit", "exit": "limit", "stoploss": "market", "stoploss_on_exchange": False}
    order_time_in_force = {"entry": "GTC", "exit": "GTC"}

    def populate_indicators(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        df = dataframe
        hl2 = (df["high"] + df["low"]) / 2
        df["atr"] = ta.ATR(df, timeperiod=self.atr_len.value)
        mult = self.mult.value

        upper_band = hl2 + mult * df["atr"]
        lower_band = hl2 - mult * df["atr"]

        # supertrend cizgisi: final_upper/final_lower ratchet
        n = len(df)
        fu = np.full(n, np.nan)
        fl = np.full(n, np.nan)
        st = np.full(n, np.nan)
        trend = np.zeros(n, dtype=int)  # 1=long bias, -1=short bias

        for i in range(1, n):
            if not np.isfinite(upper_band.iloc[i]):
                continue
            if i == 1 or not np.isfinite(fu[i - 1]):
                fu[i] = upper_band.iloc[i]
                fl[i] = lower_band.iloc[i]
                trend[i] = 1 if df["close"].iloc[i] > fl[i] else -1
                st[i] = fl[i] if trend[i] == 1 else fu[i]
                continue
            # ratchet
            fu[i] = upper_band.iloc[i] if (upper_band.iloc[i] < fu[i - 1] or df["close"].iloc[i - 1] > fu[i - 1]) else fu[i - 1]
            fl[i] = lower_band.iloc[i] if (lower_band.iloc[i] > fl[i - 1] or df["close"].iloc[i - 1] < fl[i - 1]) else fl[i - 1]
            prev_trend = trend[i - 1]
            if prev_trend == 1 and df["close"].iloc[i] < fl[i]:
                trend[i] = -1
            elif prev_trend == -1 and df["close"].iloc[i] > fu[i]:
                trend[i] = 1
            else:
                trend[i] = prev_trend
            st[i] = fl[i] if trend[i] == 1 else fu[i]

        df["st_line"] = st
        df["st_trend"] = trend
        return df

    def populate_entry_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["st_trend"] == 1) & (dataframe["st_trend"].shift(1) == -1),
            "enter_long",
        ] = 1
        return dataframe

    def populate_exit_trend(self, dataframe: DataFrame, metadata: dict) -> DataFrame:
        dataframe.loc[
            (dataframe["st_trend"] == -1) & (dataframe["st_trend"].shift(1) == 1),
            "exit_long",
        ] = 1
        return dataframe
