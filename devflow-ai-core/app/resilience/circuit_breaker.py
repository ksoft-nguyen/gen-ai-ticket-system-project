"""Pure bounded retry and circuit-breaker state, with injectable monotonic time."""

from dataclasses import dataclass
from enum import StrEnum


class CircuitOpen(RuntimeError):
    pass


class CircuitState(StrEnum):
    CLOSED = "closed"
    OPEN = "open"
    HALF_OPEN = "half_open"


@dataclass(frozen=True)
class RetryPolicy:
    max_attempts: int = 3
    base_delay_seconds: float = 0.1
    max_delay_seconds: float = 2.0

    def __post_init__(self) -> None:
        if self.max_attempts < 1 or not 0 <= self.base_delay_seconds <= self.max_delay_seconds:
            raise ValueError("Invalid bounded retry policy")

    def delay(self, attempt: int) -> float:
        """Delay before another try; max_attempts includes the initial attempt."""
        if not 1 <= attempt < self.max_attempts:
            raise ValueError("Retry attempt is outside the configured limit")
        return float(
            min(self.max_delay_seconds, self.base_delay_seconds * 2 ** min(attempt - 1, 30))
        )

    def should_retry(self, *, attempt: int, transient: bool) -> bool:
        return transient and 1 <= attempt < self.max_attempts


class CircuitBreaker:
    """One dependency per instance. Local state is not a distributed circuit."""

    def __init__(self, failure_threshold: int = 5, cooldown_seconds: float = 60.0) -> None:
        if failure_threshold < 1 or cooldown_seconds <= 0:
            raise ValueError("Invalid circuit breaker policy")
        self.failure_threshold = failure_threshold
        self.cooldown_seconds = cooldown_seconds
        self.state = CircuitState.CLOSED
        self.failures = 0
        self.opened_at = 0.0
        self.probe_in_flight = False

    def before_call(self, now: float) -> None:
        if self.state == CircuitState.OPEN:
            if now - self.opened_at < self.cooldown_seconds:
                raise CircuitOpen("Dependency circuit is open")
            self.state = CircuitState.HALF_OPEN
        if self.state == CircuitState.HALF_OPEN:
            if self.probe_in_flight:
                raise CircuitOpen("Dependency recovery probe is already running")
            self.probe_in_flight = True

    def record_success(self) -> None:
        self.state = CircuitState.CLOSED
        self.failures = 0
        self.probe_in_flight = False

    def record_failure(self, now: float) -> None:
        self.failures += 1
        if self.state == CircuitState.HALF_OPEN or self.failures >= self.failure_threshold:
            self.state = CircuitState.OPEN
            self.opened_at = now
        self.probe_in_flight = False
