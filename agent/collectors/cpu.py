"""Read-only CPU telemetry collector for ServerPulse."""

import os
from typing import Any
import psutil


def prime_cpu_counters() -> None:
    """Prime psutil's internal CPU counters so the next call measures a real interval."""
    try:
        psutil.cpu_percent(interval=None)
        psutil.cpu_percent(interval=None, percpu=True)
    except (OSError, RuntimeError):
        pass


def collect_cpu(*, primed: bool = True) -> dict[str, Any]:
    """Collect CPU utilization, core counts, frequency, and OS load averages."""
    total_percent: float | None = None
    per_core_percent: list[float] | None = None

    if primed:
        try:
            total_percent = round(float(psutil.cpu_percent(interval=None)), 1)
            per_core_percent = [
                round(float(val), 1) for val in psutil.cpu_percent(interval=None, percpu=True)
            ]
        except (OSError, RuntimeError):
            total_percent = None
            per_core_percent = None

    try:
        physical_cores = psutil.cpu_count(logical=False)
        logical_cores = psutil.cpu_count(logical=True)
    except (OSError, RuntimeError):
        physical_cores = None
        logical_cores = None

    freq_info: dict[str, Any] = {
        "available": False,
        "current": None,
        "min": None,
        "max": None,
    }
    try:
        freq = psutil.cpu_freq()
        if freq is not None and freq.current is not None:
            freq_info = {
                "available": True,
                "current": round(float(freq.current), 1),
                "min": round(float(freq.min), 1) if freq.min is not None else None,
                "max": round(float(freq.max), 1) if freq.max is not None else None,
            }
    except (NotImplementedError, PermissionError, OSError, RuntimeError):
        pass

    load_avg: dict[str, Any] = {
        "available": False,
        "oneMin": None,
        "fiveMin": None,
        "fifteenMin": None,
        "reason": None,
    }
    try:
        one, five, fifteen = os.getloadavg()
        load_avg = {
            "available": True,
            "oneMin": round(float(one), 2),
            "fiveMin": round(float(five), 2),
            "fifteenMin": round(float(fifteen), 2),
            "reason": None,
        }
    except (AttributeError, OSError):
        load_avg["reason"] = "OS load average is unavailable on this platform."

    return {
        "available": total_percent is not None,
        "totalPercent": total_percent,
        "perCorePercent": per_core_percent,
        "cores": {
            "physical": physical_cores,
            "logical": logical_cores,
        },
        "freqMhz": freq_info,
        "loadAvg": load_avg,
    }
