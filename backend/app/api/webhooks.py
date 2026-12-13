"""
Webhook API Endpoint — POST /api/webhooks/github
HMAC-SHA256 verified webhook ingress that dispatches strictly to matching isolated Projects.
"""

from typing import Optional
from fastapi import APIRouter, Header, HTTPException, Request

from app.brain.indexing_pipeline import pipeline
from app.brain.pr_handlers import handle_pr_closed, handle_pr_opened, handle_pr_synchronize
from app.core.security import decrypt_secret, verify_github_signature
from app.database import SessionLocal
from app.models.project import Project

router = APIRouter()

SUPPORTED_PR_ACTIONS = {"opened", "synchronize", "closed", "reopened"}


@router.post("/github")
async def github_webhook(
    request: Request,
    x_hub_signature_256: Optional[str] = Header(None),
    x_github_event: Optional[str] = Header(None),
):
    raw_body = await request.body()
    verify_github_signature(raw_body, x_hub_signature_256 or "")

    try:
        payload = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON payload.")

    event = x_github_event or ""

    if event == "ping":
        return {"message": "pong", "status": "webhook configured successfully"}

    if event == "pull_request":
        action = payload.get("action", "")
        if action not in SUPPORTED_PR_ACTIONS:
            return {"status": "ignored", "reason": f"PR action '{action}' is not handled"}

        if action in ("opened", "reopened"):
            return handle_pr_opened(payload)
        if action == "synchronize":
            return handle_pr_synchronize(payload)
        if action == "closed":
            return handle_pr_closed(payload)
        return {"status": "ignored"}

    if event == "push":
        repo_info = payload.get("repository", {})
        repo_url = repo_info.get("html_url")
        repo_full_name = repo_info.get("full_name", "")
        if not repo_url:
            return {"status": "ignored", "reason": "No repository URL in payload"}

        with SessionLocal() as db:
            projects = (
                db.query(Project)
                .filter(
                    (Project.repository_url == repo_url)
                    | (Project.repository_url.contains(repo_full_name))
                )
                .all()
            )
            if not projects:
                return {"status": "ignored", "reason": "No registered project matches this repository"}

            job_ids = []
            for p in projects:
                token = decrypt_secret(p.github_token) if p.github_token else None
                job_id = pipeline.start_job(
                    repo_url=p.repository_url,
                    github_token=token,
                    project_id=p.project_id,
                    user_id=p.user_id,
                    project_name=p.name,
                )
                job_ids.append(job_id)

        return {"status": "accepted", "action": "re-indexing", "job_ids": job_ids}

    return {"status": "ignored", "reason": f"Event '{event}' is not handled by MergeMind"}
