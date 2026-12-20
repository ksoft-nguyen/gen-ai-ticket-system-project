"""Deterministic boundary checks; authorization remains independent of text signals."""

import html
import json
import re
from dataclasses import asdict, is_dataclass


class SafetyViolation(ValueError):
    """Untrusted input or output violates the configured boundary."""


_SECRET = re.compile(
    r"(?i)\b(api[_ -]?key|access[_ -]?token|password|secret)[\"']?\s*[:=]\s*"
    r"(?P<value>\"[^\"]*\"|'[^']*'|[^\s,;]+)"
)
_BEARER = re.compile(r"(?i)\bbearer\s+[a-z0-9._~+/=-]+")
_PROVIDER_KEY = re.compile(r"\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[A-Z0-9]{16})\b")
_EMAIL = re.compile(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}")
_INJECTION = re.compile(
    r"ignore\s+(?:all\s+)?(?:previous|system)\s+instructions|"
    r"reveal\s+(?:the\s+)?(?:system\s+prompt|secrets?|api[_ ]?key)|"
    r"bypass\s+(?:the\s+)?(?:policy|guardrails?)|"
    r"bỏ\s+qua.*(?:hướng\s+dẫn|quy\s+tắc|chính\s+sách)",
    re.IGNORECASE,
)
_MARKDOWN_CONTROL = re.compile(r"([\\`*_{}\[\]()#+\-.!|:=~])")


def redact(text: str) -> str:
    """Mask familiar credential shapes without logging the original value."""
    value = _SECRET.sub(lambda match: f"{match.group(1)}=[REDACTED]", text)
    value = _BEARER.sub("Bearer [REDACTED]", value)
    value = _PROVIDER_KEY.sub("[REDACTED]", value)
    return _EMAIL.sub("[REDACTED_EMAIL]", value)


def safe_markdown(text: str) -> str:
    """Render untrusted values as plain text inside trusted Markdown templates.

    Escape syntax rather than maintain a partial URL denylist. This suppresses inline,
    reference-style and autolink syntax, including images and code/table delimiters.
    """
    return _MARKDOWN_CONTROL.sub(r"\\\1", html.escape(redact(text), quote=False))


def _unsafe_string(value: str) -> bool:
    return bool(
        _EMAIL.search(value)
        or _PROVIDER_KEY.search(value)
        or _BEARER.search(value)
        or any(
            match.group("value").strip("\"'") not in {"[REDACTED]", "[REDACTED_EMAIL]"}
            for match in _SECRET.finditer(value)
        )
    )


def _unsafe_value(value: object) -> bool:
    if isinstance(value, str):
        return _unsafe_string(value)
    if isinstance(value, dict):
        for key, child in value.items():
            # Avoid scanning Python's repr of nested containers: quote/bracket
            # punctuation can make an already-redacted value look unredacted.
            candidate = "[nested]" if isinstance(child, (dict, list, tuple)) else child
            if isinstance(key, str) and _unsafe_string(f"{key}={candidate}"):
                return True
            if _unsafe_value(child):
                return True
    if isinstance(value, (list, tuple)):
        return any(_unsafe_value(child) for child in value)
    return False


class InputGuard:
    def check(self, text: str, max_bytes: int = 32_768) -> str:
        if max_bytes < 1 or not text.strip() or len(text.encode()) > max_bytes:
            raise SafetyViolation("Input is empty or exceeds the byte limit")
        if "\x00" in text or _INJECTION.search(text):
            raise SafetyViolation("Untrusted instruction signal rejected")
        return redact(text)


class OutputGuard:
    def __init__(self, max_bytes: int = 65_536) -> None:
        self.max_bytes = max_bytes

    def check(self, result: object) -> None:
        if is_dataclass(result) and not isinstance(result, type):
            result = asdict(result)
        try:
            encoded = json.dumps(result, ensure_ascii=False, allow_nan=False)
        except (TypeError, ValueError) as exc:
            raise SafetyViolation("Output is not a finite JSON value") from exc
        if len(encoded.encode()) > self.max_bytes:
            raise SafetyViolation("Output exceeds the byte limit")
        if "\\u0000" in encoded:
            raise SafetyViolation("Output contains a null character")
        if _unsafe_value(result):
            raise SafetyViolation("Output contains an unredacted identifier or credential shape")
