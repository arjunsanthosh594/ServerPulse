"""Integration tests for all Flask telemetry endpoints using real OS metrics."""

import pytest

from app import create_app
from config import AgentConfig
from sampler import MetricSampler


@pytest.fixture(scope="module")
def agent_client():
    cfg = AgentConfig(
        host="127.0.0.1",
        port=5000,
        sample_interval_sec=2.0,
        monitored_services=("docker", "nginx", "ssh"),
        agent_version="1.0.0",
    )
    sampler = MetricSampler(
        sample_interval_sec=cfg.sample_interval_sec,
        monitored_services=cfg.monitored_services,
        prime_delay_sec=0.15,
    )
    sampler.start()
    app = create_app(cfg, sampler=sampler, start_sampler=False)
    try:
        yield app.test_client()
    finally:
        sampler.stop()


def test_all_endpoints_return_real_telemetry(agent_client):
    health = agent_client.get("/health")
    assert health.status_code == 200
    assert health.get_json()["sampleReady"] is True

    metrics = agent_client.get("/metrics")
    assert metrics.status_code == 200
    m_data = metrics.get_json()["data"]
    assert m_data["cpu"]["available"] is True
    assert m_data["memory"]["available"] is True
    assert m_data["disk"]["available"] is True
    assert m_data["network"]["available"] is True
    assert m_data["processes"]["available"] is True
    assert len(m_data["processes"]["top"]) > 0
    assert m_data["uptime"]["seconds"] >= 0

    cpu = agent_client.get("/cpu")
    assert cpu.status_code == 200
    assert isinstance(cpu.get_json()["data"]["totalPercent"], float)

    memory = agent_client.get("/memory")
    assert memory.status_code == 200
    assert memory.get_json()["data"]["virtual"]["totalBytes"] > 0

    disk = agent_client.get("/disk")
    assert disk.status_code == 200
    assert len(disk.get_json()["data"]["partitions"]) >= 1

    network = agent_client.get("/network")
    assert network.status_code == 200
    assert network.get_json()["data"]["totals"]["bytesRecv"] >= 0
    assert network.get_json()["data"]["rates"]["available"] is True

    procs = agent_client.get("/processes?sort=memory&order=desc&limit=10")
    assert procs.status_code == 200
    assert len(procs.get_json()["data"]["processes"]) <= 10

    services = agent_client.get("/services")
    assert services.status_code == 200
    svc_data = services.get_json()["data"]
    assert "available" in svc_data
    assert "counts" in svc_data

    system = agent_client.get("/system")
    assert system.status_code == 200
    sys_data = system.get_json()["data"]
    assert sys_data["hostname"]
    assert sys_data["collectedAt"]


def test_query_validation_and_readonly_enforcement(agent_client):
    bad_sort = agent_client.get("/processes?sort=invalid")
    assert bad_sort.status_code == 400
    assert bad_sort.get_json()["error"]["code"] == "INVALID_PARAMETER"

    bad_limit = agent_client.get("/processes?limit=9999")
    assert bad_limit.status_code == 400

    bad_svc_status = agent_client.get("/services?status=restart")
    assert bad_svc_status.status_code == 400

    for method_call in (
        agent_client.post("/processes"),
        agent_client.delete("/services"),
        agent_client.put("/metrics"),
    ):
        assert method_call.status_code == 405
        assert method_call.get_json()["error"]["code"] == "METHOD_NOT_ALLOWED"
