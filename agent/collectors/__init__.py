"""Shared read-only telemetry collector helpers for ServerPulse Python agent."""


def calc_rate(current: int, previous: int | None, elapsed_sec: float | None) -> float | None:
    """Calculate positive monotonic byte/sec rate, returning None on counter reset or invalid dt."""
    if previous is None or elapsed_sec is None or elapsed_sec <= 0:
        return None
    if current < previous:
        return None
    return round((current - previous) / elapsed_sec, 1)
