"""
Security utilities:
- GitHub webhook HMAC-SHA256 verification
- Symmetric Fernet encryption/decryption for stored repository access tokens
- Safe filename sanitization & path traversal prevention
- Lightweight in-memory sliding-window rate limiting
"""

import base64
import hashlib
import hmac
import re
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, status

from app.core.config import settings

_ENC_PREFIX = "enc:v1:"


def _get_fernet() -> Fernet:
    """Derive a valid 32-byte URL-safe base64 Fernet key from ENCRYPTION_KEY or JWT_SECRET."""
    raw = (settings.ENCRYPTION_KEY or settings.JWT_SECRET).encode("utf-8")
    digest = hashlib.sha256(raw).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plain: Optional[str]) -> Optional[str]:
    """Encrypts a sensitive token for at-rest storage. Returns None/empty unchanged."""
    if not plain:
        return plain
    if plain.startswith(_ENC_PREFIX):
        return plain
    token = _get_fernet().encrypt(plain.encode("utf-8")).decode("utf-8")
    return f"{_ENC_PREFIX}{token}"


def decrypt_secret(stored: Optional[str]) -> Optional[str]:
    """Decrypts an encrypted secret. Supports legacy plaintext values transparently."""
    if not stored:
        return stored
    if not stored.startswith(_ENC_PREFIX):
        return stored
    ciphertext = stored[len(_ENC_PREFIX):]
    try:
        return _get_fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        return ""


def sanitize_filename(filename: str) -> str:
    """Strip directory components and unsafe characters from uploaded filenames."""
    base = Path(filename or "file").name
    cleaned = re.sub(r"[^a-zA-Z0-9._\-]", "_", base).strip("._")
    return cleaned or "document"


def safe_resolve_path(base_dir: Path, target_path: Path) -> Path:
    """Ensure target_path resolves strictly inside base_dir (prevents path traversal)."""
    resolved_base = base_dir.resolve()
    resolved_target = target_path.resolve()
    try:
        resolved_target.relative_to(resolved_base)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied.",
        )
    return resolved_target


def redact_secrets(text: str) -> str:
    """Remove any GitHub/API tokens from error messages before logging or returning."""
    if not text:
        return ""
    text = re.sub(r"https://[^/@\s]+@github\.com", "https://***@github.com", text)
    text = re.sub(r"\b(gh[pousr]_[A-Za-z0-9_]{10,})\b", "***", text)
    return text


def verify_github_signature(payload_body: bytes, signature_header: str) -> bool:
    """
    Verifies that a webhook payload was sent by GitHub by validating the HMAC-SHA256 signature.
    """
    if not settings.GITHUB_WEBHOOK_SECRET:
        raise HTTPException(status_code=500, detail="Webhook secret is not configured.")

    if not signature_header:
        raise HTTPException(
            status_code=401,
            detail="X-Hub-Signature-256 header is missing. Ensure the webhook secret is configured in GitHub.",
        )

    if not signature_header.startswith("sha256="):
        raise HTTPException(status_code=401, detail="Invalid signature format.")

    secret_bytes = settings.GITHUB_WEBHOOK_SECRET.encode("utf-8")
    expected_signature = "sha256=" + hmac.new(
        key=secret_bytes,
        msg=payload_body,
        digestmod=hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected_signature, signature_header):
        raise HTTPException(
            status_code=401,
            detail="Signature mismatch. Payload may have been tampered with.",
        )

    return True


class RateLimiter:
    """Simple thread-safe sliding-window in-memory rate limiter."""

    def __init__(self, max_requests: int = 20, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            q = self._buckets[key]
            while q and q[0] < cutoff:
                q.popleft()
            if len(q) >= self.max_requests:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please try again shortly.",
                )
            q.append(now)


auth_rate_limiter = RateLimiter(max_requests=30, window_seconds=60)


def rate_limit_auth(request: Request) -> None:
    client_ip = request.client.host if request.client else "unknown"
    auth_rate_limiter.check(f"auth:{client_ip}")
