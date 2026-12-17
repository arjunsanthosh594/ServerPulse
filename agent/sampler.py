"""Thread-safe periodic background metric sampler for ServerPulse agent."""

import copy
from datetime import datetime, timezone
import threading
import time
from typing import Any

from collectors.cpu import collect_cpu, prime_cpu_counters
from collectors.disk import collect_disk
from collectors.memory import collect_memory
from collectors.network import collect_network
from collectors.processes import ProcessCollector
from collectors.services import DEFAULT_SERVICES, collect_services
from collectors.system_info import collect_system_info


class MetricSampler:
    """Periodically samples OS telemetry in a daemon thread and caches snapshots."""

    def __init__(
        self,
        *,
        sample_interval_sec: float = 2.0,
        monitored_services: tuple[str, ...] = DEFAULT_SERVICES,
        prime_delay_sec: float = 0.15,
    ) -> None:
        self._interval_sec = sample_interval_sec
        self._monitored_services = monitored_services
        self._prime_delay_sec = prime_delay_sec
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

        self._process_collector = ProcessCollector()
        self._prev_mono: float | None = None
        self._prev_disk_io: dict[str, int] | None = None
        self._prev_net_total: dict[str, int] | None = None
        self._prev_net_nic: dict[str, dict[str, int]] | None = None
        self._snapshot: dict[str, Any] | None = None

    def start(self) -> None:
        """Prime counters, collect an initial snapshot, and launch the background loop."""
        if self._thread is not None and self._thread.is_alive():
            return

        self._stop_event.clear()
        self._prime_baselines()
        if self._prime_delay_sec > 0:
            time.sleep(self._prime_delay_sec)
        self.sample_once()

        self._thread = threading.Thread(
            target=self._run_loop,
            name="serverpulse-sampler",
            daemon=True,
        )
        self._thread.start()

    def stop(self) -> None:
        """Signal the background sampling thread to stop cleanly."""
        self._stop_event.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        self._thread = None

    def _prime_baselines(self) -> None:
        prime_cpu_counters()
        self._process_collector.prime()
        _, disk_io = collect_disk()
        _, net_total, net_nic = collect_network()
        self._prev_mono = time.monotonic()
        self._prev_disk_io = disk_io
        self._prev_net_total = net_total
        self._prev_net_nic = net_nic

    def _run_loop(self) -> None:
        while not self._stop_event.wait(self._interval_sec):
            try:
                self.sample_once()
            except Exception:
                # Keep sampler thread resilient across transient OS errors
                continue

    def sample_once(self) -> dict[str, Any]:
        """Execute one complete telemetry collection cycle and update cached snapshot."""
        now_mono = time.monotonic()
        elapsed = (
            now_mono - self._prev_mono
            if self._prev_mono is not None and now_mono > self._prev_mono
            else None
        )

        cpu_data = collect_cpu(primed=self._prev_mono is not None)
        memory_data = collect_memory()
        disk_data, next_disk_io = collect_disk(
            prev_io=self._prev_disk_io,
            elapsed_sec=elapsed,
        )
        network_data, next_net_total, next_net_nic = collect_network(
            prev_total=self._prev_net_total,
            prev_per_nic=self._prev_net_nic,
            elapsed_sec=elapsed,
        )
        process_data = self._process_collector.collect(primed=self._prev_mono is not None)
        service_data = collect_services(self._monitored_services)
        system_data = collect_system_info()

        collected_at = system_data["collectedAt"]
        uptime_data = {
            "seconds": system_data["uptimeSeconds"],
            "bootTimeIso": system_data["bootTimeIso"],
        }

        snapshot = {
            "cpu": cpu_data,
            "memory": memory_data,
            "disk": disk_data,
            "network": network_data,
            "processes": process_data,
            "services": service_data,
            "system": system_data,
            "uptime": uptime_data,
            "collectedAt": collected_at,
            "sampleMonotonic": now_mono,
        }

        with self._lock:
            self._prev_mono = now_mono
            self._prev_disk_io = next_disk_io
            self._prev_net_total = next_net_total
            self._prev_net_nic = next_net_nic
            self._snapshot = snapshot

        return copy.deepcopy(snapshot)

    def get_snapshot(self) -> dict[str, Any] | None:
        """Return a thread-safe deep copy of the latest cached metric snapshot."""
        with self._lock:
            if self._snapshot is None:
                return None
            return copy.deepcopy(self._snapshot)

    def get_age_seconds(self) -> float | None:
        """Return elapsed monotonic seconds since the latest snapshot was captured."""
        with self._lock:
            if self._snapshot is None:
                return None
            return round(max(0.0, time.monotonic() - self._snapshot["sampleMonotonic"]), 2)
