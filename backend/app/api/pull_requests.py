"""
Pull Request API — /api/prs (Strictly Authenticated & Tenant Isolated)
"""

import asyncio
import threading
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.brain import get_owned_project
from app.core.auth import get_current_user
from app.core.config import settings
from app.core.security import decrypt_secret
from app.database import get_db
from app.graph.neo4j_client import neo4j_client
from app.models.project import Project
from app.models.user import User

router = APIRouter()


def _get_project_token(proj: Project) -> str:
    if proj.github_token:
        dec = decrypt_secret(proj.github_token)
        if dec:
            return dec
    return settings.GITHUB_TOKEN or ""


def _repo_full_name(repo_url: str) -> str:
    parts = repo_url.rstrip("/").split("/")
    if len(parts) >= 2:
        return f"{parts[-2]}/{parts[-1].replace('.git', '')}"
    return ""


class MergeRequest(BaseModel):
    repo_url: Optional[str] = None
    project_id: Optional[str] = None
    commit_message: Optional[str] = "Merged via MergeMind"


class CommentRequest(BaseModel):
    repo_url: Optional[str] = None
    project_id: Optional[str] = None
    comment: str


class AnalyzeRequest(BaseModel):
    repo_url: Optional[str] = None
    project_id: Optional[str] = None
    sync: Optional[bool] = False


def _fetch_pr_node(project_id: str, user_id: int, pr_number: int) -> Optional[dict]:
    with neo4j_client.get_session() as session:
        result = session.run(
            """
            MATCH (pr:PullRequest {project_id: $project_id, user_id: $user_id, pr_number: $pr_number})
            RETURN pr
            LIMIT 1
            """,
            project_id=project_id,
            user_id=user_id,
            pr_number=pr_number,
        ).single()
        if not result:
            return None
        return dict(result["pr"])


def _fetch_pr_files(pr_id: str, user_id: int) -> list:
    with neo4j_client.get_session() as session:
        result = session.run(
            """
            MATCH (pr:PullRequest {id: $pr_id, user_id: $user_id})-[:MODIFIES]->(f:File {user_id: $user_id})
            RETURN f.path AS path, f.language AS language
            """,
            pr_id=pr_id,
            user_id=user_id,
        )
        return [{"path": r["path"], "language": r["language"]} for r in result]


def _fetch_github_pr_details(repo_full_name: str, pr_number: int, token: str) -> dict:
    empty = {
        "diff": "", "commits": [], "body": "", "changed_files": [],
        "additions": 0, "deletions": 0, "head_branch": "", "base_branch": "",
        "mergeable": None, "mergeable_state": "unknown",
        "github_url": "", "created_at": "", "updated_at": "",
    }
    if not token or not repo_full_name:
        return empty

    try:
        from github import Github

        g = Github(token)
        repo = g.get_repo(repo_full_name)
        pr = repo.get_pull(pr_number)

        commits = [
            {
                "sha": c.sha[:7],
                "message": c.commit.message.split("\n")[0],
                "author": c.commit.author.name if c.commit.author else "unknown",
                "date": c.commit.author.date.isoformat() if c.commit.author and c.commit.author.date else "",
            }
            for c in pr.get_commits()
        ]

        diff_parts = []
        changed_files = []
        for f in pr.get_files():
            diff_parts.append(f"--- {f.filename}\n{f.patch or ''}")
            changed_files.append(
                {
                    "filename": f.filename,
                    "status": f.status,
                    "additions": f.additions,
                    "deletions": f.deletions,
                    "changes": f.changes,
                }
            )

        return {
            "diff": "\n\n".join(diff_parts),
            "commits": commits,
            "body": pr.body or "",
            "changed_files": changed_files,
            "additions": pr.additions,
            "deletions": pr.deletions,
            "head_branch": pr.head.ref if pr.head else "",
            "base_branch": pr.base.ref if pr.base else "",
            "mergeable": pr.mergeable,
            "mergeable_state": pr.mergeable_state or "unknown",
            "github_url": pr.html_url or "",
            "created_at": pr.created_at.isoformat() if pr.created_at else "",
            "updated_at": pr.updated_at.isoformat() if pr.updated_at else "",
        }
    except Exception as e:
        print(f"[PR API] GitHub fetch error: {e}")
        return empty


@router.get("")
async def list_prs(
    repo_url: Optional[str] = None,
    project_id: Optional[str] = None,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=project_id, repo_url=repo_url)
    repo_fragment = _repo_full_name(proj.repository_url)
    token = _get_project_token(proj)
    user_id = current_user.id

    with neo4j_client.get_session() as session:
        query = """
            MATCH (pr:PullRequest {project_id: $project_id, user_id: $user_id})
        """
        params = {"project_id": proj.project_id, "user_id": user_id, "status": status}
        if status:
            query += " WHERE pr.status = $status"
        query += " RETURN pr ORDER BY pr.created_at DESC"

        result = session.run(query, **params)
        prs = []
        seen_nums = set()
        unanalyzed_prs = []

        for r in result:
            node = dict(r["pr"])
            pr_num = node.get("pr_number")
            if pr_num in seen_nums:
                continue
            seen_nums.add(pr_num)

            agent_status = node.get("agent_status") or ""
            prio = node.get("agent_priority") or ("High" if node.get("agent_has_errors") else "Normal")

            if not agent_status and node.get("status") == "OPEN" and pr_num:
                unanalyzed_prs.append(pr_num)

            prs.append(
                {
                    "id": pr_num or node.get("id"),
                    "pr_number": pr_num,
                    "title": node.get("title", ""),
                    "author": node.get("author", "unknown"),
                    "status": node.get("status", "OPEN"),
                    "timestamp": node.get("created_at", 0),
                    "priority": prio,
                    "has_errors": bool(node.get("agent_has_errors", False)),
                    "agent_status": agent_status,
                    "head_branch": node.get("head_branch", ""),
                    "base_branch": node.get("base_branch", ""),
                    "github_url": node.get("github_url", ""),
                }
            )

    if unanalyzed_prs and repo_fragment and token:
        from app.agent.orchestrator import run_agent_for_pr

        for pnum in unanalyzed_prs[:3]:
            threading.Thread(
                target=run_agent_for_pr,
                args=(repo_fragment, pnum, token, proj.project_id, user_id),
                daemon=True,
            ).start()

    return {"prs": prs}


@router.get("/{pr_number}")
async def get_pr_detail(
    pr_number: int,
    repo_url: Optional[str] = None,
    project_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=project_id, repo_url=repo_url)
    token = _get_project_token(proj)
    repo_full_name = _repo_full_name(proj.repository_url)
    user_id = current_user.id

    node = _fetch_pr_node(proj.project_id, user_id, pr_number)
    if not node:
        raise HTTPException(status_code=404, detail=f"PR #{pr_number} not found.")

    pr_id = node.get("id", "")
    files_in_graph = _fetch_pr_files(pr_id, user_id)
    gh_data = _fetch_github_pr_details(repo_full_name, pr_number, token)

    agent_status = node.get("agent_status") or ""
    if not agent_status and token and repo_full_name:
        from app.agent.orchestrator import run_agent_for_pr

        threading.Thread(
            target=run_agent_for_pr,
            args=(repo_full_name, pr_number, token, proj.project_id, user_id),
            daemon=True,
        ).start()
        agent_status = "ANALYZING"

    return {
        "pr_number": pr_number,
        "title": node.get("title", "") or f"Pull Request #{pr_number}",
        "author": node.get("author", "unknown"),
        "status": node.get("status", "OPEN"),
        "body": gh_data.get("body") or node.get("body", ""),
        "head_branch": gh_data.get("head_branch") or node.get("head_branch", ""),
        "base_branch": gh_data.get("base_branch") or node.get("base_branch", ""),
        "github_url": gh_data.get("github_url") or node.get("github_url", ""),
        "created_at": gh_data.get("created_at") or str(node.get("created_at", "")),
        "updated_at": gh_data.get("updated_at", ""),
        "additions": gh_data.get("additions", 0),
        "deletions": gh_data.get("deletions", 0),
        "changed_files": gh_data.get("changed_files", []),
        "commits": gh_data.get("commits", []),
        "diff": gh_data.get("diff", ""),
        "mergeable": gh_data.get("mergeable"),
        "mergeable_state": gh_data.get("mergeable_state", "unknown"),
        "agent_priority": node.get("agent_priority", ""),
        "agent_priority_reason": node.get("agent_priority_reason", ""),
        "agent_has_errors": bool(node.get("agent_has_errors", False)),
        "agent_issues": node.get("agent_issues") or [],
        "agent_fix_steps": node.get("agent_fix_steps") or [],
        "agent_fix_code": node.get("agent_fix_code", ""),
        "agent_fix": node.get("agent_fix", ""),
        "agent_github_comment": node.get("agent_github_comment", ""),
        "agent_summary": node.get("agent_summary", ""),
        "agent_status": agent_status,
        "files_in_graph": files_in_graph,
    }


@router.post("/{pr_number}/analyze")
async def analyze_pr(
    pr_number: int,
    req: AnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=req.project_id, repo_url=req.repo_url)
    token = _get_project_token(proj)
    repo_full_name = _repo_full_name(proj.repository_url)
    if not repo_full_name:
        raise HTTPException(status_code=400, detail="Invalid repository URL")

    node = _fetch_pr_node(proj.project_id, current_user.id, pr_number)
    if not node:
        raise HTTPException(status_code=404, detail=f"PR #{pr_number} not found.")

    from app.agent.orchestrator import run_agent_for_pr

    if req.sync:
        loop = asyncio.get_event_loop()
        await loop.run_in_executor(
            None,
            run_agent_for_pr,
            repo_full_name,
            pr_number,
            token,
            proj.project_id,
            current_user.id,
        )
        return {"status": "analysis_completed", "pr_number": pr_number}

    threading.Thread(
        target=run_agent_for_pr,
        args=(repo_full_name, pr_number, token, proj.project_id, current_user.id),
        daemon=True,
    ).start()
    return {"status": "analysis_started", "pr_number": pr_number}


@router.post("/{pr_number}/merge")
async def merge_pr(
    pr_number: int,
    req: MergeRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=req.project_id, repo_url=req.repo_url)
    token = _get_project_token(proj)
    repo_full_name = _repo_full_name(proj.repository_url)

    if not token:
        raise HTTPException(status_code=400, detail="No GitHub token configured for this project.")
    if not repo_full_name:
        raise HTTPException(status_code=400, detail="Invalid repository URL.")

    node = _fetch_pr_node(proj.project_id, current_user.id, pr_number)
    if not node:
        raise HTTPException(status_code=404, detail=f"PR #{pr_number} not found.")

    try:
        from github import Github

        g = Github(token)
        repo = g.get_repo(repo_full_name)
        pr = repo.get_pull(pr_number)

        if pr.state == "closed":
            raise HTTPException(status_code=400, detail="PR is already closed.")
        if pr.mergeable is False:
            raise HTTPException(status_code=409, detail=f"PR is not mergeable. State: {pr.mergeable_state}")

        merge_result = pr.merge(
            commit_message=req.commit_message or "Merged via MergeMind",
            merge_method="merge",
        )

        with neo4j_client.get_session() as session:
            session.run(
                """
                MATCH (pr:PullRequest {project_id: $project_id, user_id: $user_id, pr_number: $pr_number})
                SET pr.status = 'MERGED'
                """,
                project_id=proj.project_id,
                user_id=current_user.id,
                pr_number=pr_number,
            )

        return {
            "status": "merged",
            "sha": merge_result.sha,
            "message": merge_result.message,
            "pr_number": pr_number,
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Merge failed: {str(e)}")


@router.post("/{pr_number}/comment")
async def post_pr_comment(
    pr_number: int,
    req: CommentRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=req.project_id, repo_url=req.repo_url)
    token = _get_project_token(proj)
    repo_full_name = _repo_full_name(proj.repository_url)

    if not token:
        raise HTTPException(status_code=400, detail="No GitHub token configured for this project.")

    node = _fetch_pr_node(proj.project_id, current_user.id, pr_number)
    if not node:
        raise HTTPException(status_code=404, detail=f"PR #{pr_number} not found.")

    try:
        from github import Github

        g = Github(token)
        repo = g.get_repo(repo_full_name)
        pr = repo.get_pull(pr_number)
        comment = pr.create_issue_comment(req.comment)

        with neo4j_client.get_session() as session:
            session.run(
                """
                MATCH (pr:PullRequest {project_id: $project_id, user_id: $user_id, pr_number: $pr_number})
                SET pr.agent_summary = $summary
                """,
                project_id=proj.project_id,
                user_id=current_user.id,
                pr_number=pr_number,
                summary=req.comment,
            )

        return {"status": "comment_posted", "comment_id": comment.id, "pr_number": pr_number}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to post comment: {str(e)}")
