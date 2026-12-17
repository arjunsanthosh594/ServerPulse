"""Unit tests for all ServerPulse metric collectors and edge-case handling."""

import subprocess
from types import SimpleNamespace

import psutil

from collectors.cpu import collect_cpu, prime_cpu_counters
from collectors.disk import collect_disk
from collectors.memory import collect_memory
from collectors.network import collect_network
from collectors.processes import ProcessCollector, filter_and_sort_processes
from collectors.services import collect_services
from collectors.system_info import _read_cpu_model, _read_linux_os_release, collect_system_info


def test_cpu_unprimed_returns_unavailable_instead_of_fake_zero():
    cpu = collect_cpu(primed=False)
    assert cpu["available"] is False
    assert cpu["totalPercent"] is None
    assert cpu["perCorePercent"] is None
    assert cpu["cores"]["logical"] >= 1


def test_cpu_handles_missing_freq_and_unsupported_loadavg(monkeypatch):
    prime_cpu_counters()
    monkeypatch.setattr(psutil, "cpu_freq", lambda: None)
    monkeypatch.setattr("os.getloadavg", lambda: (_ for _ in ()).throw(OSError("unsupported")), raising=False)

    cpu = collect_cpu(primed=True)
    assert cpu["available"] is True
    assert isinstance(cpu["totalPercent"], float)
    assert cpu["freqMhz"]["available"] is False
    assert cpu["freqMhz"]["current"] is None
    assert cpu["loadAvg"]["available"] is False
    assert cpu["loadAvg"]["oneMin"] is None


def test_memory_collects_real_values_and_handles_swap_error(monkeypatch):
    mem = collect_memory()
    assert mem["available"] is True
    assert mem["virtual"]["totalBytes"] > 0
    assert 0.0 <= mem["virtual"]["percent"] <= 100.0

    monkeypatch.setattr(psutil, "swap_memory", lambda: (_ for _ in ()).throw(OSError("no swap")))
    mem_no_swap = collect_memory()
    assert mem_no_swap["swap"]["available"] is False
    assert mem_no_swap["swap"]["percent"] is None


def test_disk_handles_counter_reset_without_negative_rates(monkeypatch):
    fake_io = SimpleNamespace(read_count=10, write_count=5, read_bytes=1000, write_bytes=500)
    monkeypatch.setattr(psutil, "disk_io_counters", lambda: fake_io)

    disk_data, _ = collect_disk(prev_io={"readBytes": 5000, "writeBytes": 2000}, elapsed_sec=2.0)
    assert disk_data["io"]["available"] is True
    assert disk_data["io"]["readBytesPerSec"] is None
    assert disk_data["io"]["writeBytesPerSec"] is None

    disk_data_ok, _ = collect_disk(prev_io={"readBytes": 600, "writeBytes": 100}, elapsed_sec=2.0)
    assert disk_data_ok["io"]["readBytesPerSec"] == 200.0
    assert disk_data_ok["io"]["writeBytesPerSec"] == 200.0


def test_network_calculates_rates_and_handles_counter_resets(monkeypatch):
    fake_total = SimpleNamespace(bytes_sent=10000, bytes_recv=20000, packets_sent=10, packets_recv=20)
    monkeypatch.setattr(psutil, "net_io_counters", lambda pernic=False: {} if pernic else fake_total)
    monkeypatch.setattr(psutil, "net_if_stats", lambda: {})
    monkeypatch.setattr(psutil, "net_if_addrs", lambda: {})

    # Valid delta
    net_ok, _, _ = collect_network(
        prev_total={"bytesSent": 6000, "bytesRecv": 10000},
        elapsed_sec=2.0,
    )
    assert net_ok["rates"]["available"] is True
    assert net_ok["rates"]["uploadBytesPerSec"] == 2000.0
    assert net_ok["rates"]["downloadBytesPerSec"] == 5000.0

    # Counter reset (curr < prev)
    net_reset, _, _ = collect_network(
        prev_total={"bytesSent": 99999, "bytesRecv": 20000},
        elapsed_sec=2.0,
    )
    assert net_reset["rates"]["available"] is False
    assert net_reset["rates"]["uploadBytesPerSec"] is None


def test_process_collector_interval_and_filtering():
    collector = ProcessCollector()
    collector.prime()
    snap = collector.collect(primed=True)
    assert snap["available"] is True
    assert snap["counts"]["total"] > 0
    assert len(snap["processes"]) > 0

    first = snap["processes"][0]
    assert {"pid", "name", "status", "cpuPercent", "memoryPercent"}.issubset(first.keys())

    filtered = filter_and_sort_processes(
        snap["processes"],
        search=str(first["pid"]),
        sort="pid",
        order="asc",
        limit=10,
    )
    assert any(p["pid"] == first["pid"] for p in filtered)


def test_services_handles_missing_systemctl():
    result = collect_services(which_fn=lambda _cmd: None)
    assert result["available"] is False
    assert "not available" in result["unavailableReason"].lower()
    assert result["services"] == []


def test_services_parses_active_failed_and_not_found_units():
    responses = {
        "docker.service": "Id=docker.service\nLoadState=loaded\nActiveState=active\nSubState=running\nUnitFileState=enabled\nDescription=Docker Engine\n",
        "nginx.service": "Id=nginx.service\nLoadState=loaded\nActiveState=failed\nSubState=failed\nUnitFileState=enabled\nDescription=Nginx HTTP Server\n",
        "ssh.service": "Id=ssh.service\nLoadState=not-found\nActiveState=inactive\nSubState=dead\nUnitFileState=\nDescription=ssh.service\n",
    }

    def fake_runner(args, **_kwargs):
        unit = args[2]
        return SimpleNamespace(returncode=0, stdout=responses[unit], stderr="")

    result = collect_services(
        ("docker", "nginx", "ssh", "bad;rm -rf /"),
        runner=fake_runner,
        which_fn=lambda _cmd: "/usr/bin/systemctl",
    )

    assert result["available"] is True
    assert result["counts"] == {
        "total": 3,
        "active": 1,
        "inactive": 0,
        "failed": 1,
        "notFound": 1,
    }
    by_name = {s["name"]: s for s in result["services"]}
    assert by_name["docker"]["active"] == "active"
    assert by_name["nginx"]["active"] == "failed"
    assert by_name["ssh"]["installed"] is False
    assert by_name["ssh"]["active"] == "not-found"


def test_services_handles_timeout_and_permission_errors():
    def timeout_runner(_args, **_kwargs):
        raise subprocess.TimeoutExpired(cmd="systemctl", timeout=2.5)

    res_timeout = collect_services(runner=timeout_runner, which_fn=lambda _c: "/bin/systemctl")
    assert res_timeout["available"] is False
    assert "timed out" in res_timeout["unavailableReason"].lower()

    def perm_runner(_args, **_kwargs):
        raise PermissionError("denied")

    res_perm = collect_services(runner=perm_runner, which_fn=lambda _c: "/bin/systemctl")
    assert res_perm["available"] is False
    assert "permissions" in res_perm["unavailableReason"].lower()


def test_system_info_collects_host_metadata():
    sys_info = collect_system_info()
    assert sys_info["hostname"]
    assert sys_info["os"]["kernel"]
    assert sys_info["os"]["arch"]
    assert sys_info["hardware"]["logicalCores"] >= 1
    assert sys_info["uptimeSeconds"] >= 0
    assert sys_info["collectedAt"]


def test_linux_disk_partition_filtering_and_root_priority(monkeypatch):
    fake_parts = [
        SimpleNamespace(device="/dev/loop0", mountpoint="/snap/core22/1", fstype="squashfs", opts="ro"),
        SimpleNamespace(device="overlay", mountpoint="/var/lib/docker/overlay2/abc/merged", fstype="overlay", opts="rw"),
        SimpleNamespace(device="/dev/nvme0n1p1", mountpoint="/", fstype="ext4", opts="rw"),
        SimpleNamespace(device="/dev/nvme0n1p15", mountpoint="/boot/efi", fstype="vfat", opts="rw"),
    ]
    usages = {
        "/": SimpleNamespace(total=50 * 1024**3, used=20 * 1024**3, free=30 * 1024**3, percent=40.0),
        "/boot/efi": SimpleNamespace(total=100 * 1024**2, used=10 * 1024**2, free=90 * 1024**2, percent=10.0),
    }
    monkeypatch.setattr(psutil, "disk_partitions", lambda all=False: fake_parts)
    monkeypatch.setattr(psutil, "disk_usage", lambda m: usages[m])
    monkeypatch.setattr(psutil, "disk_io_counters", lambda: None)

    disk_data, _ = collect_disk()
    assert disk_data["available"] is True
    assert [p["mountpoint"] for p in disk_data["partitions"]] == ["/", "/boot/efi"]
    assert disk_data["primary"]["mountpoint"] == "/"
    assert disk_data["totals"]["peakPercent"] == 40.0


def test_linux_network_prefers_eth_over_docker_and_loopback(monkeypatch):
    fake_total = SimpleNamespace(bytes_sent=1000, bytes_recv=2000, packets_sent=10, packets_recv=20)
    fake_stats = {
        "lo": SimpleNamespace(isup=True, speed=0, mtu=65536),
        "docker0": SimpleNamespace(isup=True, speed=0, mtu=1500),
        "ens5": SimpleNamespace(isup=True, speed=5000, mtu=9001),
    }
    monkeypatch.setattr(psutil, "net_io_counters", lambda pernic=False: {} if pernic else fake_total)
    monkeypatch.setattr(psutil, "net_if_stats", lambda: fake_stats)
    monkeypatch.setattr(psutil, "net_if_addrs", lambda: {})

    net_data, _, _ = collect_network()
    assert net_data["primaryInterface"] == "ens5"


def test_linux_os_release_and_cpuinfo_parsing(tmp_path):
    os_release = tmp_path / "os-release"
    os_release.write_text(
        'NAME="Ubuntu"\nVERSION_ID="24.04"\nVERSION_CODENAME=noble\nPRETTY_NAME="Ubuntu 24.04.1 LTS"\n',
        encoding="utf-8",
    )
    parsed = _read_linux_os_release(os_release)
    assert parsed["NAME"] == "Ubuntu"
    assert parsed["VERSION_ID"] == "24.04"
    assert parsed["PRETTY_NAME"] == "Ubuntu 24.04.1 LTS"

    cpuinfo = tmp_path / "cpuinfo"
    cpuinfo.write_text("processor\t: 0\nmodel name\t: AMD EPYC 7R13 Processor\n", encoding="utf-8")
    assert _read_cpu_model(cpuinfo) == "AMD EPYC 7R13 Processor"
