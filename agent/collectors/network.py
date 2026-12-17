"""Read-only network traffic and interface telemetry collector for ServerPulse."""

import socket
from typing import Any
import psutil

from collectors import calc_rate


VIRTUAL_IFACE_PREFIXES = ("lo", "docker", "br-", "veth", "virbr", "tun", "tap", "wg")


def _is_virtual_interface(name: str) -> bool:
    lowered = name.lower()
    if lowered == "lo" or lowered.startswith("loopback"):
        return True
    return lowered.startswith(VIRTUAL_IFACE_PREFIXES[1:])


def _family_label(family: Any) -> str:
    if family == socket.AF_INET:
        return "IPv4"
    if family == socket.AF_INET6:
        return "IPv6"
    return "MAC"


def collect_network(
    prev_total: dict[str, int] | None = None,
    prev_per_nic: dict[str, dict[str, int]] | None = None,
    elapsed_sec: float | None = None,
) -> tuple[dict[str, Any], dict[str, int] | None, dict[str, dict[str, int]]]:
    """Collect network cumulative counters, monotonic throughput rates, and interfaces."""
    totals_data: dict[str, Any] = {
        "available": False,
        "bytesSent": None,
        "bytesRecv": None,
        "packetsSent": None,
        "packetsRecv": None,
    }
    rates_data: dict[str, Any] = {
        "available": False,
        "uploadBytesPerSec": None,
        "downloadBytesPerSec": None,
    }
    next_total: dict[str, int] | None = None

    try:
        net_total = psutil.net_io_counters()
        if net_total is not None:
            sent = int(net_total.bytes_sent)
            recv = int(net_total.bytes_recv)
            next_total = {"bytesSent": sent, "bytesRecv": recv}
            totals_data = {
                "available": True,
                "bytesSent": sent,
                "bytesRecv": recv,
                "packetsSent": int(net_total.packets_sent),
                "packetsRecv": int(net_total.packets_recv),
            }
            up_rate = calc_rate(
                sent,
                prev_total["bytesSent"] if prev_total else None,
                elapsed_sec,
            )
            down_rate = calc_rate(
                recv,
                prev_total["bytesRecv"] if prev_total else None,
                elapsed_sec,
            )
            rates_data = {
                "available": up_rate is not None and down_rate is not None,
                "uploadBytesPerSec": up_rate,
                "downloadBytesPerSec": down_rate,
            }
    except (PermissionError, OSError, RuntimeError):
        pass

    try:
        if_stats = psutil.net_if_stats()
    except (PermissionError, OSError, RuntimeError):
        if_stats = {}

    try:
        if_addrs = psutil.net_if_addrs()
    except (PermissionError, OSError, RuntimeError):
        if_addrs = {}

    try:
        per_nic_io = psutil.net_io_counters(pernic=True)
    except (PermissionError, OSError, RuntimeError):
        per_nic_io = {}

    all_names = sorted(set(if_stats.keys()) | set(per_nic_io.keys()))
    interfaces: list[dict[str, Any]] = []
    next_per_nic: dict[str, dict[str, int]] = {}
    primary_interface: str | None = None
    fallback_interface: str | None = None

    for name in all_names:
        stat = if_stats.get(name)
        io = per_nic_io.get(name)
        addrs = if_addrs.get(name, [])

        is_up = bool(stat.isup) if stat is not None else False
        speed_mbps = int(stat.speed) if stat is not None and stat.speed > 0 else None
        mtu = int(stat.mtu) if stat is not None and stat.mtu > 0 else None

        tx_total = int(io.bytes_sent) if io is not None else None
        rx_total = int(io.bytes_recv) if io is not None else None
        if tx_total is not None and rx_total is not None:
            next_per_nic[name] = {"bytesSent": tx_total, "bytesRecv": rx_total}

        prev_nic = (prev_per_nic or {}).get(name)
        tx_rate = (
            calc_rate(tx_total, prev_nic["bytesSent"] if prev_nic else None, elapsed_sec)
            if tx_total is not None
            else None
        )
        rx_rate = (
            calc_rate(rx_total, prev_nic["bytesRecv"] if prev_nic else None, elapsed_sec)
            if rx_total is not None
            else None
        )

        formatted_addrs = [
            {
                "family": _family_label(addr.family),
                "address": addr.address,
            }
            for addr in addrs
            if getattr(addr, "address", None)
        ]

        if is_up and name.lower() != "lo" and not name.lower().startswith("loopback"):
            if not _is_virtual_interface(name) and primary_interface is None:
                primary_interface = name
            elif fallback_interface is None:
                fallback_interface = name

        interfaces.append({
            "name": name,
            "isUp": is_up,
            "speedMbps": speed_mbps,
            "mtu": mtu,
            "txTotalBytes": tx_total,
            "rxTotalBytes": rx_total,
            "txBytesPerSec": tx_rate,
            "rxBytesPerSec": rx_rate,
            "addresses": formatted_addrs,
        })

    return (
        {
            "available": totals_data["available"],
            "primaryInterface": primary_interface or fallback_interface,
            "totals": totals_data,
            "rates": rates_data,
            "interfaces": interfaces,
        },
        next_total,
        next_per_nic,
    )
