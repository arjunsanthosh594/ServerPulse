"""Read-only disk partition and I/O telemetry collector for ServerPulse."""

from typing import Any
import psutil

from collectors import calc_rate

IGNORED_FSTYPES = frozenset({
    "squashfs",
    "tmpfs",
    "devtmpfs",
    "devfs",
    "proc",
    "sysfs",
    "cgroup",
    "cgroup2",
    "overlay",
    "efivarfs",
    "autofs",
    "nsfs",
    "fuse.lxcfs",
    "rpc_pipefs",
    "binfmt_misc",
    "tracefs",
    "debugfs",
    "securityfs",
    "hugetlbfs",
    "mqueue",
    "pstore",
})


def _is_eligible_partition(part: Any) -> bool:
    fstype = (part.fstype or "").lower()
    if fstype in IGNORED_FSTYPES:
        return False
    if part.mountpoint.startswith(("/snap/", "/var/lib/docker/")):
        return False
    opts = (part.opts or "").lower()
    if "cdrom" in opts and not fstype:
        return False
    return True


def collect_disk(
    prev_io: dict[str, int] | None = None,
    elapsed_sec: float | None = None,
) -> tuple[dict[str, Any], dict[str, int] | None]:
    """Collect storage partition usage and disk I/O throughput metrics."""
    partitions: list[dict[str, Any]] = []
    seen_devices: set[str] = set()
    total_bytes_sum = 0
    used_bytes_sum = 0
    free_bytes_sum = 0

    try:
        raw_partitions = psutil.disk_partitions(all=False)
    except (PermissionError, OSError, RuntimeError):
        raw_partitions = []

    for part in raw_partitions:
        if not _is_eligible_partition(part):
            continue
        try:
            usage = psutil.disk_usage(part.mountpoint)
        except (PermissionError, OSError):
            continue
        if usage.total <= 0:
            continue

        entry = {
            "device": part.device,
            "mountpoint": part.mountpoint,
            "fstype": part.fstype or "unknown",
            "totalBytes": int(usage.total),
            "usedBytes": int(usage.used),
            "freeBytes": int(usage.free),
            "availableBytes": int(usage.free),
            "percent": round(float(usage.percent), 1),
        }
        partitions.append(entry)

        dedup_key = part.device or part.mountpoint
        if dedup_key not in seen_devices:
            seen_devices.add(dedup_key)
            total_bytes_sum += int(usage.total)
            used_bytes_sum += int(usage.used)
            free_bytes_sum += int(usage.free)

    primary = next((p for p in partitions if p["mountpoint"] == "/"), None)
    if primary is None and partitions:
        primary = max(partitions, key=lambda p: p["totalBytes"])

    peak_percent = max((p["percent"] for p in partitions), default=None)
    overall_percent = (
        round((used_bytes_sum / total_bytes_sum) * 100.0, 1)
        if total_bytes_sum > 0
        else None
    )

    io_data: dict[str, Any] = {
        "available": False,
        "readCount": None,
        "writeCount": None,
        "readBytes": None,
        "writeBytes": None,
        "readBytesPerSec": None,
        "writeBytesPerSec": None,
    }
    next_io_snapshot: dict[str, int] | None = None

    try:
        io = psutil.disk_io_counters()
        if io is not None:
            curr_read = int(io.read_bytes)
            curr_write = int(io.write_bytes)
            next_io_snapshot = {
                "readBytes": curr_read,
                "writeBytes": curr_write,
            }
            io_data = {
                "available": True,
                "readCount": int(io.read_count),
                "writeCount": int(io.write_count),
                "readBytes": curr_read,
                "writeBytes": curr_write,
                "readBytesPerSec": calc_rate(
                    curr_read,
                    prev_io["readBytes"] if prev_io else None,
                    elapsed_sec,
                ),
                "writeBytesPerSec": calc_rate(
                    curr_write,
                    prev_io["writeBytes"] if prev_io else None,
                    elapsed_sec,
                ),
            }
    except (PermissionError, OSError, RuntimeError):
        pass

    return (
        {
            "available": len(partitions) > 0,
            "partitions": partitions,
            "primary": primary,
            "totals": {
                "totalBytes": total_bytes_sum if partitions else None,
                "usedBytes": used_bytes_sum if partitions else None,
                "freeBytes": free_bytes_sum if partitions else None,
                "availableBytes": free_bytes_sum if partitions else None,
                "percent": overall_percent,
                "peakPercent": peak_percent,
            },
            "io": io_data,
        },
        next_io_snapshot,
    )
