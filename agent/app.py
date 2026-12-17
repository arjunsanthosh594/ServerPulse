"""Flask application factory and read-only telemetry REST API for ServerPulse agent."""

import atexit
from datetime import datetime, timezone
import platform
from typing import Any
from flask import Flask, jsonify, request
import psutil

from collectors.processes import filter_and_sort_processes
from config import AgentConfig, load_config
from sampler import MetricSampler

ALLOWED_PROCESS_SORTS = frozenset({"cpu", "memory", "pid", "name"})
ALLOWED_PROCESS_ORDERS = frozenset({"asc", "desc"})
ALLOWED_SERVICE_STATUSES = frozenset({"all", "active", "inactive", "failed", "not-found"})


def create_app(
    config: AgentConfig | None = None,
    *,
    sampler: MetricSampler | None = None,
    start_sampler: bool = True,
) -> Flask:
    """Create and configure the Flask monitoring agent application."""
    cfg = config or load_config()
    metric_sampler = sampler or MetricSampler(
        sample_interval_sec=cfg.sample_interval_sec,
        monitored_services=cfg.monitored_services,
    )
    if start_sampler and sampler is None:
        metric_sampler.start()
        atexit.register(metric_sampler.stop)

    app = Flask(__name__)
    app.config["AGENT_CONFIG"] = cfg
    app.config["METRIC_SAMPLER"] = metric_sampler

    def _envelope(data: Any, snapshot: dict[str, Any]) -> tuple[Any, int]:
        return jsonify({
            "success": True,
            "data": data,
            "meta": {
                "agentVersion": cfg.agent_version,
                "sampleIntervalSec": cfg.sample_interval_sec,
                "collectedAt": snapshot.get("collectedAt"),
                "sampleAgeSec": metric_sampler.get_age_seconds(),
            },
        }), 200

    def _require_snapshot() -> tuple[dict[str, Any] | None, tuple[Any, int] | None]:
        snapshot = metric_sampler.get_snapshot()
        if snapshot is None:
            return None, (
                jsonify({
                    "success": False,
                    "error": {
                        "code": "TELEMETRY_NOT_READY",
                        "message": "Monitoring telemetry snapshot is not ready yet.",
                    },
                    "meta": {
                        "agentVersion": cfg.agent_version,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    },
                }),
                503,
            )
        return snapshot, None

    def _bad_request(message: str) -> tuple[Any, int]:
        return jsonify({
            "success": False,
            "error": {
                "code": "INVALID_PARAMETER",
                "message": message,
            },
        }), 400

    def health_handler():
        snapshot = metric_sampler.get_snapshot()
        return jsonify({
            "status": "ok",
            "service": "serverpulse-agent",
            "agentVersion": cfg.agent_version,
            "psutilVersion": psutil.__version__,
            "sampleIntervalSec": cfg.sample_interval_sec,
            "sampleReady": snapshot is not None,
            "sampleAgeSec": metric_sampler.get_age_seconds(),
            "platform": platform.system().lower(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }), 200

    app.add_url_rule("/health", view_func=health_handler, methods=["GET"])
    app.add_url_rule("/api/v1/health", view_func=health_handler, methods=["GET"])

    @app.get("/metrics")
    def get_metrics():
        snapshot, err = _require_snapshot()
        if err:
            return err

        procs = snapshot["processes"]
        sys_info = snapshot["system"]
        payload = {
            "cpu": snapshot["cpu"],
            "memory": snapshot["memory"],
            "disk": snapshot["disk"],
            "network": snapshot["network"],
            "uptime": snapshot["uptime"],
            "processes": {
                "available": procs["available"],
                "counts": procs["counts"],
                "top": procs["processes"][:5],
            },
            "services": snapshot["services"],
            "system": {
                "hostname": sys_info["hostname"],
                "os": sys_info["os"],
            },
        }
        return _envelope(payload, snapshot)

    @app.get("/cpu")
    def get_cpu():
        snapshot, err = _require_snapshot()
        if err:
            return err
        return _envelope(snapshot["cpu"], snapshot)

    @app.get("/memory")
    def get_memory():
        snapshot, err = _require_snapshot()
        if err:
            return err
        return _envelope(snapshot["memory"], snapshot)

    @app.get("/disk")
    def get_disk():
        snapshot, err = _require_snapshot()
        if err:
            return err
        return _envelope(snapshot["disk"], snapshot)

    @app.get("/network")
    def get_network():
        snapshot, err = _require_snapshot()
        if err:
            return err
        return _envelope(snapshot["network"], snapshot)

    @app.get("/processes")
    def get_processes():
        snapshot, err = _require_snapshot()
        if err:
            return err

        sort_by = request.args.get("sort", "cpu").strip().lower()
        if sort_by not in ALLOWED_PROCESS_SORTS:
            return _bad_request("sort must be one of: cpu, memory, pid, name.")

        order = request.args.get("order", "desc").strip().lower()
        if order not in ALLOWED_PROCESS_ORDERS:
            return _bad_request("order must be either asc or desc.")

        raw_limit = request.args.get("limit", "100").strip()
        try:
            limit = int(raw_limit)
        except ValueError:
            return _bad_request("limit must be a valid integer.")
        if not 1 <= limit <= 500:
            return _bad_request("limit must be between 1 and 500.")

        search = request.args.get("search", "")
        proc_snapshot = snapshot["processes"]
        filtered = filter_and_sort_processes(
            proc_snapshot["processes"],
            search=search,
            sort=sort_by,
            order=order,
            limit=limit,
        )

        return _envelope(
            {
                "available": proc_snapshot["available"],
                "counts": proc_snapshot["counts"],
                "processes": filtered,
            },
            snapshot,
        )

    @app.get("/services")
    def get_services():
        snapshot, err = _require_snapshot()
        if err:
            return err

        status_filter = request.args.get("status", "all").strip().lower()
        if status_filter not in ALLOWED_SERVICE_STATUSES:
            return _bad_request(
                "status must be one of: all, active, inactive, failed, not-found."
            )

        search = request.args.get("search", "").strip().lower()
        svc_snapshot = snapshot["services"]

        services_list = svc_snapshot["services"]
        if svc_snapshot["available"]:
            services_list = [
                svc
                for svc in services_list
                if (status_filter == "all" or svc.get("active") == status_filter)
                and (
                    not search
                    or search in (svc.get("unit") or "").lower()
                    or search in (svc.get("name") or "").lower()
                    or search in (svc.get("description") or "").lower()
                )
            ]

        return _envelope(
            {
                "available": svc_snapshot["available"],
                "unavailableReason": svc_snapshot["unavailableReason"],
                "counts": svc_snapshot["counts"],
                "services": services_list,
            },
            snapshot,
        )

    @app.get("/system")
    def get_system():
        snapshot, err = _require_snapshot()
        if err:
            return err
        return _envelope(snapshot["system"], snapshot)

    @app.errorhandler(404)
    def not_found(_err):
        return jsonify({
            "success": False,
            "error": {
                "code": "NOT_FOUND",
                "message": "The requested endpoint does not exist.",
            },
        }), 404

    @app.errorhandler(405)
    def method_not_allowed(_err):
        return jsonify({
            "success": False,
            "error": {
                "code": "METHOD_NOT_ALLOWED",
                "message": "HTTP method is not allowed for this endpoint.",
            },
        }), 405

    @app.errorhandler(Exception)
    def internal_error(_err):
        return jsonify({
            "success": False,
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "An unexpected internal agent error occurred.",
            },
        }), 500

    return app


if __name__ == "__main__":
    agent_config = load_config()
    flask_app = create_app(agent_config)
    flask_app.run(
        host=agent_config.host,
        port=agent_config.port,
        debug=False,
        use_reloader=False,
    )
