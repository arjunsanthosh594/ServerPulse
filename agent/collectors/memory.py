"""Read-only RAM and swap memory telemetry collector for ServerPulse."""

from typing import Any
import psutil


def collect_memory() -> dict[str, Any]:
    """Collect physical virtual memory and swap utilization metrics."""
    virtual_data: dict[str, Any] = {
        "available": False,
        "totalBytes": None,
        "usedBytes": None,
        "availableBytes": None,
        "freeBytes": None,
        "cachedBytes": None,
        "buffersBytes": None,
        "percent": None,
    }
    try:
        vm = psutil.virtual_memory()
        cached = getattr(vm, "cached", None)
        buffers = getattr(vm, "buffers", None)
        virtual_data = {
            "available": True,
            "totalBytes": int(vm.total),
            "usedBytes": int(vm.used),
            "availableBytes": int(vm.available),
            "freeBytes": int(vm.free),
            "cachedBytes": int(cached) if cached is not None else None,
            "buffersBytes": int(buffers) if buffers is not None else None,
            "percent": round(float(vm.percent), 1),
        }
    except (PermissionError, OSError, RuntimeError):
        pass

    swap_data: dict[str, Any] = {
        "available": False,
        "totalBytes": None,
        "usedBytes": None,
        "freeBytes": None,
        "percent": None,
    }
    try:
        sw = psutil.swap_memory()
        swap_data = {
            "available": True,
            "totalBytes": int(sw.total),
            "usedBytes": int(sw.used),
            "freeBytes": int(sw.free),
            "percent": round(float(sw.percent), 1),
        }
    except (PermissionError, OSError, RuntimeError):
        pass

    return {
        "available": virtual_data["available"],
        "virtual": virtual_data,
        "swap": swap_data,
    }
