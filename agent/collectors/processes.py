"""Read-only OS process telemetry collector with interval CPU% tracking."""

from datetime import datetime, timezone
from typing import Any
import psutil


class ProcessCollector:
    """Maintains Process handles across ticks so cpu_percent measures real intervals."""

    def __init__(self) -> None:
        self._cache: dict[int, tuple[float, psutil.Process]] = {}

    def prime(self) -> None:
        """Warm up per-process CPU counters before the first snapshot."""
        self.collect(primed=False)

    def collect(self, *, primed: bool = True) -> dict[str, Any]:
        """Collect running OS processes and state summary counts."""
        next_cache: dict[int, tuple[float, psutil.Process]] = {}
        processes: list[dict[str, Any]] = []
        counts = {"total": 0, "running": 0, "sleeping": 0, "other": 0}

        try:
            pid_list = psutil.pids()
        except (PermissionError, OSError, RuntimeError):
            return {
                "available": False,
                "counts": counts,
                "processes": [],
            }

        for pid in pid_list:
            if pid <= 0:
                continue
            try:
                proc, create_time = self._get_or_create_process(pid)
                if proc is None:
                    continue

                next_cache[pid] = (create_time, proc)

                cpu_raw = proc.cpu_percent(interval=None)
                if not primed:
                    continue

                with proc.oneshot():
                    name = proc.name()
                    status = proc.status()
                    try:
                        username = proc.username()
                    except (psutil.AccessDenied, OSError):
                        username = None

                    try:
                        mem_pct = round(float(proc.memory_percent()), 2)
                    except (psutil.AccessDenied, OSError):
                        mem_pct = None

                    try:
                        rss_bytes = int(proc.memory_info().rss)
                    except (psutil.AccessDenied, OSError):
                        rss_bytes = None

                counts["total"] += 1
                if status == psutil.STATUS_RUNNING:
                    counts["running"] += 1
                elif status in (psutil.STATUS_SLEEPING, getattr(psutil, "STATUS_IDLE", "idle")):
                    counts["sleeping"] += 1
                else:
                    counts["other"] += 1

                processes.append({
                    "pid": pid,
                    "name": name or f"pid-{pid}",
                    "user": username,
                    "status": status,
                    "cpuPercent": round(float(cpu_raw), 1),
                    "memoryPercent": mem_pct,
                    "memoryRssBytes": rss_bytes,
                    "createTimeIso": (
                        datetime.fromtimestamp(create_time, tz=timezone.utc).isoformat()
                        if create_time is not None
                        else None
                    ),
                })
            except (psutil.NoSuchProcess, psutil.ZombieProcess):
                continue
            except (psutil.AccessDenied, PermissionError, OSError):
                continue

        self._cache = next_cache

        if not primed:
            return {
                "available": False,
                "counts": counts,
                "processes": [],
            }

        processes.sort(key=lambda item: item["cpuPercent"] or 0.0, reverse=True)
        return {
            "available": True,
            "counts": counts,
            "processes": processes,
        }

    def _get_or_create_process(self, pid: int) -> tuple[psutil.Process | None, float | None]:
        cached = self._cache.get(pid)
        if cached is not None:
            cached_ctime, cached_proc = cached
            try:
                if cached_ctime is None:
                    if cached_proc.is_running():
                        return cached_proc, None
                    return None, None
                if cached_proc.create_time() == cached_ctime:
                    return cached_proc, cached_ctime
            except psutil.NoSuchProcess:
                return None, None
            except (psutil.AccessDenied, OSError):
                if cached_proc.is_running():
                    return cached_proc, cached_ctime
                return None, None
        try:
            proc = psutil.Process(pid)
            try:
                ctime: float | None = proc.create_time()
            except (psutil.AccessDenied, OSError):
                ctime = None
            return proc, ctime
        except (psutil.NoSuchProcess, psutil.AccessDenied, OSError):
            return None, None


def filter_and_sort_processes(
    snapshot_processes: list[dict[str, Any]],
    *,
    search: str = "",
    sort: str = "cpu",
    order: str = "desc",
    limit: int = 100,
) -> list[dict[str, Any]]:
    """Filter and sort a cached process list safely for API responses."""
    needle = search.strip().lower()
    items = (
        [
            p
            for p in snapshot_processes
            if needle in str(p.get("pid", ""))
            or needle in (p.get("name") or "").lower()
            or needle in (p.get("user") or "").lower()
        ]
        if needle
        else list(snapshot_processes)
    )

    reverse = order != "asc"
    key_map = {
        "cpu": lambda p: p.get("cpuPercent") if p.get("cpuPercent") is not None else -1.0,
        "memory": lambda p: p.get("memoryPercent") if p.get("memoryPercent") is not None else -1.0,
        "pid": lambda p: p.get("pid") or 0,
        "name": lambda p: (p.get("name") or "").lower(),
    }
    key_fn = key_map.get(sort, key_map["cpu"])
    items.sort(key=key_fn, reverse=reverse)
    return items[:limit]
