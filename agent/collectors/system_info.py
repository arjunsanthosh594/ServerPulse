"""Read-only host, operating system, hardware, and uptime collector for ServerPulse."""

from datetime import datetime, timezone
from pathlib import Path
import platform
import socket
import time
from typing import Any
import psutil


def _read_linux_os_release(path: Path = Path("/etc/os-release")) -> dict[str, str]:
    info: dict[str, str] = {}
    if not path.exists():
        return info
    try:
        for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            info[key.strip()] = val.strip().strip('"').strip("'")
    except OSError:
        return {}
    return info


def _read_cpu_model(cpuinfo_path: Path = Path("/proc/cpuinfo")) -> str | None:
    if cpuinfo_path.exists():
        try:
            for raw_line in cpuinfo_path.read_text(encoding="utf-8", errors="ignore").splitlines():
                if raw_line.lower().startswith("model name") and ":" in raw_line:
                    model = raw_line.split(":", 1)[1].strip()
                    if model:
                        return model
        except OSError:
            pass
    proc = platform.processor().strip()
    return proc or None


def collect_system_info() -> dict[str, Any]:
    """Collect host identity, OS release, kernel, hardware, boot time, and uptime."""
    now_epoch = time.time()
    collected_at = datetime.now(timezone.utc).isoformat()

    try:
        hostname = socket.gethostname()
    except OSError:
        hostname = None

    try:
        fqdn = socket.getfqdn()
    except OSError:
        fqdn = hostname

    os_release = _read_linux_os_release()
    sys_name = platform.system()
    kernel = platform.release()
    arch = platform.machine()

    pretty_name = os_release.get("PRETTY_NAME") or f"{sys_name} {kernel}".strip()
    os_name = os_release.get("NAME") or sys_name
    os_version = os_release.get("VERSION_ID") or platform.version()
    os_codename = os_release.get("VERSION_CODENAME") or None

    boot_ts: float | None = None
    boot_iso: str | None = None
    uptime_seconds: float | None = None
    try:
        boot_ts = float(psutil.boot_time())
        boot_iso = datetime.fromtimestamp(boot_ts, tz=timezone.utc).isoformat()
        uptime_seconds = round(max(0.0, now_epoch - boot_ts), 2)
    except (OSError, RuntimeError):
        pass

    try:
        total_mem = int(psutil.virtual_memory().total)
    except (OSError, RuntimeError):
        total_mem = None

    try:
        physical_cores = psutil.cpu_count(logical=False)
        logical_cores = psutil.cpu_count(logical=True)
    except (OSError, RuntimeError):
        physical_cores = None
        logical_cores = None

    addresses: list[dict[str, str]] = []
    try:
        for iface, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if addr.family == socket.AF_INET and addr.address:
                    addresses.append({
                        "interface": iface,
                        "family": "IPv4",
                        "address": addr.address,
                    })
                elif addr.family == socket.AF_INET6 and addr.address:
                    addresses.append({
                        "interface": iface,
                        "family": "IPv6",
                        "address": addr.address,
                    })
    except (OSError, RuntimeError):
        pass

    return {
        "hostname": hostname,
        "fqdn": fqdn,
        "os": {
            "name": os_name,
            "version": os_version,
            "codename": os_codename,
            "prettyName": pretty_name,
            "kernel": kernel,
            "arch": arch,
            "platform": sys_name.lower(),
        },
        "hardware": {
            "cpuModel": _read_cpu_model(),
            "physicalCores": physical_cores,
            "logicalCores": logical_cores,
            "totalMemoryBytes": total_mem,
        },
        "bootTimeTimestamp": boot_ts,
        "bootTimeIso": boot_iso,
        "uptimeSeconds": uptime_seconds,
        "runtime": {
            "pythonVersion": platform.python_version(),
            "psutilVersion": psutil.__version__,
        },
        "networkAddresses": addresses,
        "collectedAt": collected_at,
    }
