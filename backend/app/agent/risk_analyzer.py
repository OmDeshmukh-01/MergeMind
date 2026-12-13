"""
risk_analyzer.py — Deterministic & heuristic risk detector for Pull Requests.

Detects critical changes that MANDATE High Priority classification:
1. Database files (.sql, migrations, connection pools, seeds, alembic, prisma, knex)
2. .env files & pushed secret / credential leaks
3. Auth & security files (auth.py, security.py, jwt, passwords, permissions, oauth)
4. Database collection / schema / ORM model files (models/, schemas/, entities/)
5. Obvious syntax / runtime errors or unhandled flaws
"""

import re
import os
from typing import List, Dict, Any, Tuple


DATABASE_PATTERNS = [
    r"(?:^|/)(?:db|database)\.(?:py|js|ts|go|rb|php)$",
    r"(?:^|/)(?:migrations?|alembic|knex|prisma|seeds?|sql)/",
    r"\.sql$",
    r"(?:^|/)(?:datasource|connection|db_config)\.(?:py|js|ts)$",
]

ENV_SECRET_PATTERNS = [
    r"^\.env",
    r"/\.env",
    r"\.env\.(?:local|prod|production|dev|staging|test|example)$",
    r"(?:^|/)(?:credentials|secrets|service_account)\.(?:json|yml|yaml|pem|key)$",
]

AUTH_SECURITY_PATTERNS = [
    r"(?:^|/)(?:auth|security|jwt|oauth|session|permission|roles?|password|token)\.(?:py|js|ts|jsx|tsx)$",
    r"(?:^|/)(?:auth|security|middleware)/",
]

SCHEMA_MODEL_PATTERNS = [
    r"(?:^|/)(?:models?|schemas?|entities?|collections?)/",
    r"\.(?:model|schema)\.(?:py|js|ts|json)$",
    r"schema\.prisma$",
    r"(?:^|/)(?:serializers?|validators?)\.(?:py|js|ts)$",
]


def classify_changed_files(changed_files: List[str]) -> Dict[str, List[str]]:
    """
    Classify changed files into critical categories.
    """
    detected = {
        "database_files": [],
        "env_secret_files": [],
        "auth_files": [],
        "schema_model_files": [],
        "other_files": [],
    }

    for path in changed_files:
        norm_path = path.replace("\\", "/").lower()
        matched = False

        if any(re.search(pat, norm_path) for pat in ENV_SECRET_PATTERNS):
            detected["env_secret_files"].append(path)
            matched = True

        if any(re.search(pat, norm_path) for pat in DATABASE_PATTERNS):
            detected["database_files"].append(path)
            matched = True

        if any(re.search(pat, norm_path) for pat in AUTH_SECURITY_PATTERNS):
            detected["auth_files"].append(path)
            matched = True

        if any(re.search(pat, norm_path) for pat in SCHEMA_MODEL_PATTERNS):
            detected["schema_model_files"].append(path)
            matched = True

        if not matched:
            detected["other_files"].append(path)

    return detected


def evaluate_static_risks(
    changed_files: List[str],
    diff_text: str = ""
) -> Tuple[bool, List[str]]:
    """
    Evaluates whether the PR modifies critical files that unconditionally mandate HIGH priority.
    Returns: (is_critical, list of high-priority trigger reasons)
    """
    classification = classify_changed_files(changed_files)
    reasons = []

    if classification["env_secret_files"]:
        files = ", ".join(classification["env_secret_files"])
        reasons.append(
            f"Environment or secret file modified/pushed: {files}. High security impact."
        )

    if classification["database_files"]:
        files = ", ".join(classification["database_files"])
        reasons.append(
            f"Core database connection or migration files modified: {files}. High database integrity impact."
        )

    if classification["auth_files"]:
        files = ", ".join(classification["auth_files"])
        reasons.append(
            f"Authentication or security logic modified: {files}. High access control impact."
        )

    if classification["schema_model_files"]:
        files = ", ".join(classification["schema_model_files"])
        reasons.append(
            f"Database collection or schema model files modified: {files}. High data structure impact."
        )

    # Check for hardcoded secrets or raw credentials in diff
    leak_patterns = [
        (r"(?i)(api[_-]?key|secret[_-]?key|auth[_-]?token|private[_-]?key)\s*[:=]\s*['\"][A-Za-z0-9_\-]{16,}['\"]", "Possible hardcoded API key or secret token added in diff"),
        (r"(?i)password\s*[:=]\s*['\"][^'\"]{6,}['\"]", "Possible hardcoded password added in diff"),
        (r"BEGIN (?:RSA )?PRIVATE KEY", "Private cryptographic key exposed in diff"),
    ]
    for pattern, warning in leak_patterns:
        if re.search(pattern, diff_text):
            reasons.append(f"Security Alert: {warning}")

    is_critical = len(reasons) > 0
    return is_critical, reasons
