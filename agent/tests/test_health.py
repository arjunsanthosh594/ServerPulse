"""Health endpoint, config validation, and snapshot readiness tests."""

import pytest

from app import create_app
from config import AgentConfig, load_config


def test_health_endpoint_returns_ok():
    cfg = AgentConfig(
        host="127.0.0.1",
        port=5000,
        sample_interval_sec=2.0,
        monitored_services=("docker", "nginx", "ssh"),
        agent_version="1.0.0",
    )
    app = create_app(cfg, start_sampler=False)
    client = app.test_client()

    for path in ("/health", "/api/v1/health"):
        response = client.get(path)
        assert response.status_code == 200
        payload = response.get_json()
        assert payload["status"] == "ok"
        assert payload["service"] == "serverpulse-agent"
        assert payload["agentVersion"] == "1.0.0"
        assert payload["sampleIntervalSec"] == 2.0
        assert payload["sampleReady"] is False
        assert "psutilVersion" in payload
        assert "timestamp" in payload


def test_metrics_returns_503_before_first_snapshot():
    app = create_app(start_sampler=False)
    client = app.test_client()

    response = client.get("/metrics")
    assert response.status_code == 503
    payload = response.get_json()
    assert payload["success"] is False
    assert payload["error"]["code"] == "TELEMETRY_NOT_READY"


def test_unknown_route_returns_sanitized_404():
    app = create_app(start_sampler=False)
    client = app.test_client()

    response = client.get("/nonexistent")
    assert response.status_code == 404
    payload = response.get_json()
    assert payload["error"]["code"] == "NOT_FOUND"


def test_config_rejects_invalid_interval(monkeypatch, tmp_path):
    monkeypatch.setenv("SAMPLE_INTERVAL_SEC", "0")
    with pytest.raises(ValueError, match="SAMPLE_INTERVAL_SEC"):
        load_config(tmp_path / "missing.env")
