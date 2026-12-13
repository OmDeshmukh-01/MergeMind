"""
PR Event Handlers — connects GitHub PR webhooks to isolated user projects in Neo4j & Orchestrator Agent.
"""

import threading
from datetime import datetime

from app.agent.orchestrator import run_agent_for_pr
from app.brain.incremental_updater import get_changed_files, process_changed_files
from app.core.security import decrypt_secret
from app.database import SessionLocal
from app.graph.neo4j_client import neo4j_client
from app.graph.node_builder import NodeBuilder
from app.graph.relationship_builder import RelationshipBuilder
from app.models.code_entities import PullRequestModel
from app.models.project import Project


def _extract_pr_model(payload: dict, project_id: str = "", user_id: int = None) -> PullRequestModel:
    pr = payload["pull_request"]
    repo = payload["repository"]
    repo_full_name = repo["full_name"]
    pr_number = pr["number"]

    created_at_str = pr.get("created_at", "")
    try:
        dt = datetime.fromisoformat(created_at_str.replace("Z", "+00:00"))
        created_at_ms = int(dt.timestamp() * 1000)
    except Exception:
        created_at_ms = 0

    pr_id = f"pr:{project_id}:{pr_number}" if project_id else f"pr:{repo_full_name}:{pr_number}"
    repo_id = f"repo:{project_id}" if project_id else f"repo:{repo_full_name}"

    return PullRequestModel(
        id=pr_id,
        project_id=project_id,
        user_id=user_id,
        pr_number=pr_number,
        title=pr.get("title", ""),
        author=pr.get("user", {}).get("login", "unknown"),
        status="OPEN",
        base_branch=pr.get("base", {}).get("ref", ""),
        head_branch=pr.get("head", {}).get("ref", ""),
        repository_id=repo_id,
        github_url=pr.get("html_url", ""),
        created_at=created_at_ms,
    )


def _run_incremental_update(
    repo_full_name: str,
    pr_number: int,
    pr_id: str,
    repo_id: str,
    project_id: str = "",
    user_id: int = None,
    github_token: str = None,
):
    rb = RelationshipBuilder()
    neo4j_client.connect()

    try:
        changed_files = get_changed_files(repo_full_name, pr_number, github_token=github_token)

        for f in changed_files:
            file_id = f"file:{project_id or repo_id}:{f['filename']}"
            if f["status"] != "removed":
                rb.link_pr_to_file(pr_id, file_id)

        stats = process_changed_files(
            repo_id=repo_id,
            changed_files=changed_files,
            github_token=github_token,
            project_id=project_id,
            user_id=user_id,
        )
        print(f"[PR #{pr_number}] Incremental update: {stats}")

        with neo4j_client.get_session() as s:
            s.run(
                """
                MATCH (p:PullRequest {id: $pr_id})
                SET p.agent_status = 'ANALYZING',
                    p.agent_priority = 'ANALYZING...'
                """,
                pr_id=pr_id,
            )

        try:
            run_agent_for_pr(
                repo_full_name=repo_full_name,
                pr_number=pr_number,
                github_token=github_token,
                project_id=project_id,
                user_id=user_id,
            )
        except Exception as agent_e:
            print(f"[PR #{pr_number}] Orchestrator Agent failed: {agent_e}")

    except Exception as e:
        print(f"[PR #{pr_number}] Incremental update failed: {e}")


def _find_matching_projects(repo_url: str, repo_full_name: str):
    try:
        with SessionLocal() as db:
            return (
                db.query(Project)
                .filter(
                    (Project.repository_url == repo_url)
                    | (Project.repository_url.contains(repo_full_name))
                )
                .all()
            )
    except Exception as dbe:
        print(f"[Webhook] DB lookup warning: {dbe}")
        return []


def _dispatch_pr_event(payload: dict, job_label: str, github_token: str = None):
    repo = payload["repository"]
    repo_full_name = repo["full_name"]
    repo_url = repo.get("html_url", "")
    pr_number = payload["pull_request"]["number"]

    nb = NodeBuilder()
    rb = RelationshipBuilder()
    neo4j_client.connect()

    projects_found = _find_matching_projects(repo_url, repo_full_name)
    if not projects_found:
        return {"status": "ignored", "reason": "No registered project matches this repository"}

    results = []
    for p in projects_found:
        project_id = p.project_id
        user_id = p.user_id
        decrypted = decrypt_secret(p.github_token) if p.github_token else ""
        token_to_use = decrypted or github_token

        pr_model = _extract_pr_model(payload, project_id=project_id, user_id=user_id)
        repo_id = f"repo:{project_id}"

        nb.create_pull_request(pr_model)
        rb.link_pr_to_repository(pr_model.id, repo_id)

        t = threading.Thread(
            target=_run_incremental_update,
            args=(repo_full_name, pr_number, pr_model.id, repo_id, project_id, user_id, token_to_use),
            daemon=True,
        )
        t.start()
        results.append(pr_model.id)

    return {"status": "accepted", "job": job_label, "pr_ids": results}


def handle_pr_opened(payload: dict, github_token: str = None):
    return _dispatch_pr_event(payload, "pr_opened", github_token=github_token)


def handle_pr_synchronize(payload: dict, github_token: str = None):
    return _dispatch_pr_event(payload, "pr_synchronize", github_token=github_token)


def handle_pr_closed(payload: dict):
    pr = payload["pull_request"]
    repo = payload["repository"]
    repo_full_name = repo["full_name"]
    repo_url = repo.get("html_url", "")
    pr_number = pr["number"]
    was_merged = pr.get("merged", False)
    new_status = "MERGED" if was_merged else "CLOSED"

    projects_found = _find_matching_projects(repo_url, repo_full_name)
    project_ids = [p.project_id for p in projects_found]

    with neo4j_client.get_session() as session:
        if project_ids:
            session.run(
                """
                MATCH (pr:PullRequest)
                WHERE pr.pr_number = $pr_number AND pr.project_id IN $project_ids
                SET pr.status = $status,
                    pr.closed_at = timestamp()
                """,
                pr_number=pr_number,
                project_ids=project_ids,
                status=new_status,
            )

    print(f"[Webhook] PR #{pr_number} {new_status}")
    return {"status": "accepted", "job": "pr_closed", "new_status": new_status}
