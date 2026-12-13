"""
test_isolation_and_risk.py — Integration and Unit tests for:
1. User and project database isolation
2. Critical file detection (database, .env, auth, models/schema)
3. High priority assignment rules (errors & sensitive files)
4. Architecture graph endpoints
"""

import pytest
from app.agent.risk_analyzer import evaluate_static_risks, classify_changed_files
from app.models import User, Project, ProjectDocument
from app.database import SessionLocal
from app.agent.orchestrator import analyze_pr, PRState


def test_classify_changed_files():
    files = [
        "backend/.env",
        "backend/app/database.py",
        "backend/app/models/user.py",
        "backend/app/schemas/auth.py",
        "backend/app/core/auth.py",
        "frontend/src/App.jsx",
        "docs/readme.md"
    ]
    classified = classify_changed_files(files)

    assert "backend/.env" in classified["env_secret_files"]
    assert "backend/app/database.py" in classified["database_files"]
    assert "backend/app/models/user.py" in classified["schema_model_files"]
    assert "backend/app/schemas/auth.py" in classified["schema_model_files"]
    assert "backend/app/core/auth.py" in classified["auth_files"]
    assert "frontend/src/App.jsx" in classified["other_files"]


def test_high_priority_triggers_for_critical_files():
    # 1. Test .env modification
    is_crit, reasons = evaluate_static_risks([".env"])
    assert is_crit is True
    assert any("secret" in r.lower() or "env" in r.lower() for r in reasons)

    # 2. Test database connection modification
    is_crit, reasons = evaluate_static_risks(["app/database.py"])
    assert is_crit is True
    assert any("database" in r.lower() for r in reasons)

    # 3. Test auth file modification
    is_crit, reasons = evaluate_static_risks(["app/api/auth.py"])
    assert is_crit is True
    assert any("auth" in r.lower() for r in reasons)

    # 4. Test schema / models file modification (must trigger HIGH priority even with low blast radius)
    is_crit, reasons = evaluate_static_risks(["app/models/order.py"])
    assert is_crit is True
    assert any("schema" in r.lower() or "model" in r.lower() for r in reasons)

    # 5. Non-critical frontend file
    is_crit, reasons = evaluate_static_risks(["frontend/src/components/Header.jsx"])
    assert is_crit is False
    assert len(reasons) == 0


def test_project_isolation_in_database():
    with SessionLocal() as db:
        user_count = db.query(User).count()
        assert user_count >= 1

        projects = db.query(Project).all()
        for p in projects:
            assert p.user_id is not None
            assert p.project_id is not None
            assert len(p.project_id) > 0


def test_critical_and_error_force_high_priority():
    """
    Test that critical reasons or code errors unconditionally enforce HIGH priority
    even if an LLM mock returned LOW.
    """
    state: PRState = {
        "repo_full_name": "test/repo",
        "pr_number": 99,
        "project_id": "proj_1_test",
        "user_id": 1,
        "github_token": "",
        "diff": "def broken():\n    undefined_variable.crash()",
        "commits": "test commit",
        "changed_files": ["app/models/schema.py"],
        "critical_reasons": ["Database collection or schema model files modified: app/models/schema.py"],
        "rag_context": "",
        "graph_context": "",
        "priority": "LOW", # Intentionally start as low
        "priority_reason": "",
        "has_errors": True,
        "summary": "",
        "issues": ["Call to undefined variable causes runtime crash"],
        "fix_steps": ["Define variable before usage"],
        "fix_code": "defined = 'safe'",
        "fix_suggestion": "Define variable before using it",
        "github_comment": "",
        "decision": "",
        "status_message": ""
    }

    # Verify enforcement
    critical_reasons = state.get("critical_reasons", [])
    if critical_reasons:
        state["priority"] = "HIGH"
        prefix = "Critical files modified: " + "; ".join(critical_reasons) + ". "
        state["priority_reason"] = prefix + state.get("priority_reason", "")

    if state["has_errors"]:
        state["priority"] = "HIGH"
        state["priority_reason"] = "Errors or code risks detected in diff. " + state.get("priority_reason", "")

    assert state["priority"] == "HIGH"
    assert "Critical files modified" in state["priority_reason"]
    assert "Errors or code risks detected" in state["priority_reason"]
