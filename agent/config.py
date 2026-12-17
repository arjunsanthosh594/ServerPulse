"""Environment configuration loader and validator for the ServerPulse Python agent."""

from dataclasses import dataclass
import os
from pathlib import Path
from dotenv import load_dotenv


@dataclass(frozen=True)
class AgentConfig:
    """Validated configuration settings for the Python monitoring agent."""

    host: str
    port: int
    sample_interval_sec: float
    monitored_services: tuple[str, ...]
    agent_version: str


def _parse_positive_float(raw: str, name: str) -> float:
    try:
        value = float(raw)
    except ValueError as exc:
        raise ValueError(f"{name} must be a valid number.") from exc
    if value <= 0:
        raise ValueError(f"{name} must be greater than 0.")
    return value


def _parse_port(raw: str) -> int:
    try:
        port = int(raw)
    except ValueError as exc:
        raise ValueError("AGENT_PORT must be a valid integer.") from exc
    if not 1 <= port <= 65535:
        raise ValueError("AGENT_PORT must be between 1 and 65535.")
    return port


def load_config(env_path: str | Path | None = None) -> AgentConfig:
    """Load and validate configuration from environment variables."""
    target_env = Path(env_path) if env_path else Path(__file__).resolve().parent / ".env"
    if target_env.exists():
        load_dotenv(dotenv_path=target_env)

    host = os.getenv("AGENT_HOST", "127.0.0.1").strip() or "127.0.0.1"
    port = _parse_port(os.getenv("AGENT_PORT", "5000"))
    sample_interval_sec = _parse_positive_float(
        os.getenv("SAMPLE_INTERVAL_SEC", "2.0"),
        "SAMPLE_INTERVAL_SEC",
    )
    raw_services = os.getenv("MONITORED_SERVICES", "docker,nginx,ssh")
    monitored_services = tuple(
        item.strip() for item in raw_services.split(",") if item.strip()
    ) or ("docker", "nginx", "ssh")
    agent_version = os.getenv("AGENT_VERSION", "1.0.0").strip() or "1.0.0"

    return AgentConfig(
        host=host,
        port=port,
        sample_interval_sec=sample_interval_sec,
        monitored_services=monitored_services,
        agent_version=agent_version,
    )
