"""Read-only Linux systemd service status collector using unprivileged systemctl."""

import re
import shutil
import subprocess
from typing import Any

DEFAULT_SERVICES = ("docker", "nginx", "ssh")
UNIT_NAME_PATTERN = re.compile(r"^[a-zA-Z0-9@_.-]+$")
SYSTEMD_PROPERTIES = "Id,LoadState,ActiveState,SubState,Description,UnitFileState"


def _normalize_unit_name(name: str) -> str | None:
    cleaned = name.strip()
    if not cleaned or not UNIT_NAME_PATTERN.match(cleaned):
        return None
    return cleaned if cleaned.endswith(".service") else f"{cleaned}.service"


def _parse_systemctl_show(stdout: str) -> dict[str, str]:
    parsed: dict[str, str] = {}
    for line in stdout.splitlines():
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        parsed[key.strip()] = value.strip()
    return parsed


def collect_services(
    monitored_services: tuple[str, ...] | list[str] = DEFAULT_SERVICES,
    *,
    runner: Any = subprocess.run,
    which_fn: Any = shutil.which,
) -> dict[str, Any]:
    """Inspect service units via read-only `systemctl show` without root privileges."""
    empty_counts = {
        "total": 0,
        "active": 0,
        "inactive": 0,
        "failed": 0,
        "notFound": 0,
    }

    systemctl_bin = which_fn("systemctl")
    if not systemctl_bin:
        return {
            "available": False,
            "unavailableReason": "systemctl is not available on this host.",
            "counts": empty_counts,
            "services": [],
        }

    units: list[str] = []
    seen: set[str] = set()
    for raw_name in monitored_services or DEFAULT_SERVICES:
        unit = _normalize_unit_name(raw_name)
        if unit and unit not in seen:
            seen.add(unit)
            units.append(unit)

    services: list[dict[str, Any]] = []
    counts = dict(empty_counts)

    for unit in units:
        try:
            proc = runner(
                [
                    systemctl_bin,
                    "show",
                    unit,
                    "--no-page",
                    f"--property={SYSTEMD_PROPERTIES}",
                ],
                capture_output=True,
                text=True,
                timeout=2.5,
                shell=False,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {
                "available": False,
                "unavailableReason": "Timed out querying systemd service status.",
                "counts": empty_counts,
                "services": [],
            }
        except PermissionError:
            return {
                "available": False,
                "unavailableReason": "Insufficient permissions to query systemd.",
                "counts": empty_counts,
                "services": [],
            }
        except OSError:
            return {
                "available": False,
                "unavailableReason": "Failed to execute systemctl.",
                "counts": empty_counts,
                "services": [],
            }

        stderr_lower = (proc.stderr or "").lower()
        if (
            "not been booted with systemd" in stderr_lower
            or "failed to connect to bus" in stderr_lower
        ):
            return {
                "available": False,
                "unavailableReason": "Systemd is not active as PID 1 on this host.",
                "counts": empty_counts,
                "services": [],
            }

        if "permission denied" in stderr_lower or "access denied" in stderr_lower:
            return {
                "available": False,
                "unavailableReason": "Permission denied while querying systemd.",
                "counts": empty_counts,
                "services": [],
            }

        props = _parse_systemctl_show(proc.stdout or "")
        if not props:
            if proc.returncode != 0:
                return {
                    "available": False,
                    "unavailableReason": "Unable to read systemd service properties.",
                    "counts": empty_counts,
                    "services": [],
                }
            continue

        load_state = props.get("LoadState", "unknown")
        active_state = props.get("ActiveState", "unknown")
        sub_state = props.get("SubState", "unknown")
        unit_file_state = props.get("UnitFileState", "unknown")
        description = props.get("Description") or unit
        installed = load_state != "not-found"

        if not installed:
            active_state = "not-found"
            sub_state = "missing"
            counts["notFound"] += 1
        elif active_state == "active":
            counts["active"] += 1
        elif active_state == "failed":
            counts["failed"] += 1
        else:
            counts["inactive"] += 1

        counts["total"] += 1

        services.append({
            "unit": props.get("Id") or unit,
            "name": unit.removesuffix(".service"),
            "installed": installed,
            "load": load_state,
            "active": active_state,
            "sub": sub_state,
            "unitFileState": unit_file_state,
            "description": description,
        })

    return {
        "available": True,
        "unavailableReason": None,
        "counts": counts,
        "services": services,
    }
