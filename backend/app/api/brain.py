import re
import shutil
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.auth import get_current_user
from app.core.config import settings
from app.core.github_services import setup_github_webhook
from app.core.security import decrypt_secret, encrypt_secret, safe_resolve_path, sanitize_filename
from app.brain.indexing_pipeline import indexing_jobs, pipeline
from app.database import get_db
from app.graph.neo4j_client import neo4j_client
from app.ingestion.pdf_processor import (
    UPLOAD_BASE_DIR,
    delete_document_from_neo4j,
    get_document_chunks_preview,
    process_markdown,
    process_pdf,
)
from app.models.document import ProjectDocument
from app.models.job import ProcessingJob
from app.models.project import Project
from app.models.user import User

router = APIRouter()


class ProjectCreateRequest(BaseModel):
    name: str
    repository_url: str
    github_token: Optional[str] = None


class IndexRequest(BaseModel):
    project_name: str
    repository_url: str
    github_token: Optional[str] = None
    project_id: Optional[str] = None


def _clean_slug(text: str) -> str:
    return re.sub(r"[^a-zA-Z0-9_\-]", "_", text).strip("_")


def _resolve_project_id(repo_url: str, user_id: int) -> str:
    parts = repo_url.rstrip("/").split("/")
    repo_name = parts[-1].replace(".git", "") if parts else "repo"
    return f"proj_{user_id}_{_clean_slug(repo_name)}"


def get_owned_project(
    db: Session,
    user_id: int,
    project_id: Optional[str] = None,
    repo_url: Optional[str] = None,
) -> Project:
    """Resolve a project strictly owned by user_id. Raises 404 if missing or owned by another user."""
    proj = None
    if project_id:
        proj = (
            db.query(Project)
            .filter(Project.project_id == project_id, Project.user_id == user_id)
            .first()
        )
    elif repo_url:
        proj = (
            db.query(Project)
            .filter(Project.repository_url == repo_url, Project.user_id == user_id)
            .order_by(Project.created_at.desc())
            .first()
        )
    if not proj:
        raise HTTPException(status_code=404, detail="Project not found.")
    return proj


# ── Projects & Repositories API (Strictly Tenant Isolated) ───────────────────

@router.get("/projects")
async def list_projects(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    projects = (
        db.query(Project)
        .filter(Project.user_id == current_user.id)
        .order_by(Project.created_at.desc())
        .all()
    )
    return [
        {
            "id": p.id,
            "project_id": p.project_id,
            "name": p.name,
            "repository_url": p.repository_url,
            "has_token": bool(p.github_token),
            "created_at": p.created_at.isoformat() if p.created_at else "",
            "last_indexed_at": p.last_indexed_at.isoformat() if p.last_indexed_at else None,
        }
        for p in projects
    ]


@router.post("/projects")
async def create_project(
    req: ProjectCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    project_id = _resolve_project_id(req.repository_url, current_user.id)

    existing = (
        db.query(Project)
        .filter(Project.project_id == project_id, Project.user_id == current_user.id)
        .first()
    )
    if existing:
        return {
            "id": existing.id,
            "project_id": existing.project_id,
            "name": existing.name,
            "repository_url": existing.repository_url,
            "status": "already_exists",
        }

    # Guard against colliding project_id owned by another user
    if db.query(Project).filter(Project.project_id == project_id).first():
        raise HTTPException(status_code=409, detail="Project identifier conflict.")

    enc_token = encrypt_secret(req.github_token) if req.github_token else None
    project = Project(
        user_id=current_user.id,
        name=req.name.strip() or project_id,
        repository_url=req.repository_url.strip(),
        project_id=project_id,
        github_token=enc_token,
    )
    db.add(project)
    db.commit()
    db.refresh(project)

    if req.github_token:
        try:
            setup_github_webhook(req.repository_url, req.github_token)
        except Exception:
            pass

    return {
        "id": project.id,
        "project_id": project.project_id,
        "name": project.name,
        "repository_url": project.repository_url,
        "status": "created",
    }


@router.delete("/projects/{project_id}")
async def delete_project(
    project_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=project_id)

    # 1. Remove Neo4j nodes strictly matching (project_id, user_id)
    try:
        with neo4j_client.get_session() as session:
            session.run(
                """
                MATCH (n {project_id: $project_id, user_id: $user_id})
                DETACH DELETE n
                """,
                project_id=proj.project_id,
                user_id=current_user.id,
            )
            session.run(
                """
                MATCH (p:Project {id: $project_id, user_id: $user_id})
                DETACH DELETE p
                """,
                project_id=proj.project_id,
                user_id=current_user.id,
            )
    except Exception as e:
        print(f"[Project Delete] Neo4j cleanup notice: {e}")

    # 2. Remove isolated uploaded files for this project
    safe_proj = re.sub(r"[^a-zA-Z0-9._\-]", "_", proj.project_id)
    proj_upload_dir = UPLOAD_BASE_DIR / f"user_{current_user.id}" / safe_proj
    try:
        resolved = safe_resolve_path(UPLOAD_BASE_DIR, proj_upload_dir)
        if resolved.exists():
            shutil.rmtree(resolved, ignore_errors=True)
    except Exception:
        pass

    # 3. Delete SQLite project (cascades to ProjectDocuments)
    db.delete(proj)
    db.commit()
    return {"status": "deleted", "project_id": project_id}


@router.get("/repositories")
async def get_repositories(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    projects = (
        db.query(Project)
        .filter(Project.user_id == current_user.id)
        .order_by(Project.created_at.desc())
        .all()
    )
    return [
        {
            "id": p.project_id,
            "project_id": p.project_id,
            "name": p.name,
            "url": p.repository_url,
            "last_indexed_at": p.last_indexed_at.isoformat() if p.last_indexed_at else None,
        }
        for p in projects
    ]


# ── Indexing & Job Status API (Strictly Tenant Isolated) ─────────────────────

@router.post("/index")
async def start_indexing(
    req: IndexRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not req.repository_url:
        raise HTTPException(status_code=400, detail="Repository URL is required")

    user_id = current_user.id
    repo_url = req.repository_url.strip()

    if req.project_id:
        project = get_owned_project(db, user_id, project_id=req.project_id)
        project_id = project.project_id
    else:
        project_id = _resolve_project_id(repo_url, user_id)
        project = (
            db.query(Project)
            .filter(Project.project_id == project_id, Project.user_id == user_id)
            .first()
        )
        if not project:
            # Ensure global project_id uniqueness without overwriting another user
            if db.query(Project).filter(Project.project_id == project_id).first():
                raise HTTPException(status_code=409, detail="Project identifier conflict.")
            project = Project(
                user_id=user_id,
                name=req.project_name.strip() or project_id,
                repository_url=repo_url,
                project_id=project_id,
                github_token=encrypt_secret(req.github_token) if req.github_token else None,
            )
            db.add(project)
            db.commit()
            db.refresh(project)

    if req.github_token:
        project.github_token = encrypt_secret(req.github_token)
        db.commit()

    stored_token = decrypt_secret(project.github_token) if project.github_token else ""
    token_to_use = req.github_token or stored_token or settings.GITHUB_TOKEN

    if token_to_use:
        try:
            setup_github_webhook(repo_url, token_to_use)
        except Exception as e:
            print(f"[Webhook Setup] Notice: {e}")

    try:
        job_id = pipeline.start_job(
            repo_url=repo_url,
            github_token=token_to_use,
            project_id=project_id,
            user_id=user_id,
            project_name=req.project_name.strip() or project.name,
        )
        return {
            "job_id": job_id,
            "project_id": project_id,
            "repository": repo_url,
            "status": "queued",
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to start indexing: {str(e)}")


@router.get("/status/latest")
async def get_latest_status(
    repo_url: Optional[str] = None,
    project_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return latest indexing job owned strictly by current_user."""
    # Check in-memory live jobs first, filtered by user_id
    for _, job in reversed(list(indexing_jobs.items())):
        if job.get("user_id") != current_user.id:
            continue
        if project_id and job.get("project_id") == project_id:
            return job
        if repo_url and job.get("repository_url") == repo_url:
            return job

    # Fallback to persisted SQLite ProcessingJob strictly filtered by user_id
    q = db.query(ProcessingJob).filter(ProcessingJob.user_id == current_user.id)
    if project_id:
        q = q.filter(ProcessingJob.project_id == project_id)
    elif repo_url:
        q = q.filter(ProcessingJob.repository_url == repo_url)

    row = q.order_by(ProcessingJob.created_at.desc()).first()
    if row:
        return pipeline._serialize_job_row(row)

    return {
        "status": "IDLE",
        "progress": 100,
        "files_discovered": 0,
        "files_processed": 0,
        "nodes_created": 0,
        "relationships_created": 0,
        "prs_discovered": 0,
        "errors": [],
    }


@router.get("/jobs/{job_id}")
async def get_job_by_id(
    job_id: str,
    current_user: User = Depends(get_current_user),
):
    job = pipeline.get_job_status(job_id, current_user.id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return job


# ── Document Ingestion & Management API (Strictly Tenant Isolated) ───────────

@router.post("/upload-pdf")
async def upload_pdf(
    file: UploadFile = File(...),
    project_id: Optional[str] = Form(None),
    project_name: str = Form("MergeMind"),
    repo_url: Optional[str] = Form(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Accept .pdf or .md documents and ingest them strictly into a project owned by current_user."""
    raw_name = sanitize_filename(file.filename or "")
    ext = raw_name.rsplit(".", 1)[-1].lower() if "." in raw_name else ""
    if ext not in ("pdf", "md"):
        raise HTTPException(
            status_code=400,
            detail="Only PDF (.pdf) and Markdown (.md) files are supported.",
        )

    user_id = current_user.id

    if project_id:
        # Must already exist and belong to current_user! Prevents injecting docs into another user's project.
        proj_record = get_owned_project(db, user_id, project_id=project_id)
        resolved_proj_id = proj_record.project_id
    else:
        resolved_proj_id = (
            _resolve_project_id(repo_url, user_id)
            if repo_url
            else f"proj_{user_id}_{_clean_slug(project_name)}"
        )
        proj_record = (
            db.query(Project)
            .filter(Project.project_id == resolved_proj_id, Project.user_id == user_id)
            .first()
        )
        if not proj_record:
            if db.query(Project).filter(Project.project_id == resolved_proj_id).first():
                raise HTTPException(status_code=409, detail="Project identifier conflict.")
            proj_record = Project(
                user_id=user_id,
                name=project_name.strip() or resolved_proj_id,
                repository_url=repo_url or f"https://github.com/local/{_clean_slug(project_name)}",
                project_id=resolved_proj_id,
            )
            db.add(proj_record)
            db.commit()
            db.refresh(proj_record)

    try:
        if ext == "pdf":
            result = await process_pdf(file, resolved_proj_id, user_id, proj_record.name)
        else:
            result = await process_markdown(file, resolved_proj_id, user_id, proj_record.name)

        doc_entry = ProjectDocument(
            id=result["doc_id"],
            user_id=user_id,
            project_id=proj_record.id,
            filename=result["filename"],
            file_type=ext,
            file_size=result.get("file_size", 0),
            storage_path=result.get("storage_path"),
            chunk_count=result.get("chunks_processed", 0),
        )
        db.add(doc_entry)
        db.commit()

        return {
            "status": result["status"],
            "chunks_processed": result["chunks_processed"],
            "doc_id": result["doc_id"],
            "filename": result["filename"],
            "project_id": result["project_id"],
            "file_size": result.get("file_size", 0),
        }
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Error processing file: {str(e)}")


@router.get("/documents")
async def list_documents(
    project_id: Optional[str] = None,
    repo_url: Optional[str] = None,
    search: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List documents owned exclusively by current_user."""
    query = db.query(ProjectDocument).filter(ProjectDocument.user_id == current_user.id)

    if project_id or repo_url:
        proj = get_owned_project(db, current_user.id, project_id=project_id, repo_url=repo_url)
        query = query.filter(ProjectDocument.project_id == proj.id)

    if search and search.strip():
        query = query.filter(ProjectDocument.filename.ilike(f"%{search.strip()}%"))

    docs = query.order_by(ProjectDocument.created_at.desc()).all()
    return [
        {
            "id": d.id,
            "filename": d.filename,
            "file_type": d.file_type,
            "file_size": d.file_size or 0,
            "chunk_count": d.chunk_count,
            "project_db_id": d.project_id,
            "created_at": d.created_at.isoformat() if d.created_at else "",
        }
        for d in docs
    ]


@router.get("/documents/{doc_id}")
async def get_document_detail(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = (
        db.query(ProjectDocument)
        .filter(ProjectDocument.id == doc_id, ProjectDocument.user_id == current_user.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    chunks = get_document_chunks_preview(doc.id, current_user.id)
    return {
        "id": doc.id,
        "filename": doc.filename,
        "file_type": doc.file_type,
        "file_size": doc.file_size or 0,
        "chunk_count": doc.chunk_count,
        "has_file": bool(doc.storage_path),
        "created_at": doc.created_at.isoformat() if doc.created_at else "",
        "chunks": chunks,
    }


@router.get("/documents/{doc_id}/download")
async def download_document(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = (
        db.query(ProjectDocument)
        .filter(ProjectDocument.id == doc_id, ProjectDocument.user_id == current_user.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    if not doc.storage_path:
        raise HTTPException(status_code=404, detail="Original file binary is not stored for this legacy document.")

    file_path = safe_resolve_path(UPLOAD_BASE_DIR, UPLOAD_BASE_DIR / doc.storage_path)
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Document file not found on storage.")

    media_type = "application/pdf" if doc.file_type == "pdf" else "text/markdown"
    return FileResponse(
        path=str(file_path),
        filename=sanitize_filename(doc.filename),
        media_type=media_type,
    )


@router.delete("/documents/{doc_id}")
async def delete_document(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    doc = (
        db.query(ProjectDocument)
        .filter(ProjectDocument.id == doc_id, ProjectDocument.user_id == current_user.id)
        .first()
    )
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")

    delete_document_from_neo4j(doc.id, current_user.id)

    if doc.storage_path:
        try:
            file_path = safe_resolve_path(UPLOAD_BASE_DIR, UPLOAD_BASE_DIR / doc.storage_path)
            if file_path.is_file():
                file_path.unlink()
        except Exception:
            pass

    db.delete(doc)
    db.commit()
    return {"status": "deleted", "doc_id": doc_id}


# ── Dashboard API (Strictly Tenant Isolated) ─────────────────────────────────

@router.get("/dashboard")
async def get_dashboard_data(
    repo_url: Optional[str] = None,
    project_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=project_id, repo_url=repo_url)
    proj_id = proj.project_id
    user_id = current_user.id

    with neo4j_client.get_session() as session:
        prs_query = """
            MATCH (pr:PullRequest {project_id: $proj_id, user_id: $user_id})
            RETURN pr.id AS id,
                   pr.pr_number AS pr_number,
                   pr.title AS title,
                   pr.author AS author,
                   pr.status AS status,
                   pr.created_at AS created_at,
                   pr.agent_priority AS priority,
                   pr.agent_priority_reason AS priority_reason,
                   pr.agent_has_errors AS has_errors,
                   pr.agent_status AS agent_status,
                   pr.github_url AS github_url
            ORDER BY pr.created_at DESC
        """
        prs_res = session.run(prs_query, proj_id=proj_id, user_id=user_id)
        prs = []
        seen_ids = set()
        for r in prs_res:
            nid = r["id"]
            if nid in seen_ids:
                continue
            seen_ids.add(nid)
            prio = r.get("priority") or ("High" if r.get("has_errors") else "Normal")
            prs.append(
                {
                    "id": r["pr_number"] or nid,
                    "pr_number": r["pr_number"],
                    "title": r["title"] or f"Pull Request #{r['pr_number']}",
                    "author": r["author"] or "unknown",
                    "status": r["status"] or "OPEN",
                    "timestamp": r["created_at"] or 0,
                    "priority": prio,
                    "priority_reason": r.get("priority_reason") or "",
                    "has_errors": bool(r.get("has_errors", False)),
                    "agent_status": r.get("agent_status") or "",
                    "github_url": r.get("github_url") or "",
                }
            )

        total_prs = len(prs)
        active_prs = sum(1 for p in prs if p["status"] == "OPEN")

        f_res = session.run(
            "MATCH (f:File {project_id: $proj_id, user_id: $user_id}) RETURN count(f) AS c",
            proj_id=proj_id,
            user_id=user_id,
        ).single()
        total_files = f_res["c"] if f_res else 0

        e_res = session.run(
            "MATCH (e {project_id: $proj_id, user_id: $user_id}) WHERE (e:Class OR e:Function) RETURN count(e) AS c",
            proj_id=proj_id,
            user_id=user_id,
        ).single()
        total_entities = e_res["c"] if e_res else 0

        total_docs = (
            db.query(ProjectDocument)
            .filter(ProjectDocument.project_id == proj.id, ProjectDocument.user_id == user_id)
            .count()
        )

        return {
            "project_id": proj_id,
            "active_prs": prs,
            "stats": {
                "total_prs": total_prs,
                "active_prs": active_prs,
                "total_files": total_files,
                "total_entities": total_entities,
                "total_docs": total_docs,
            },
        }


# ── Architecture Graph API (Strictly Tenant Isolated) ────────────────────────

@router.get("/architecture")
async def get_architecture_graph(
    project_id: Optional[str] = None,
    repo_url: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    proj = get_owned_project(db, current_user.id, project_id=project_id, repo_url=repo_url)
    proj_id = proj.project_id
    user_id = current_user.id

    with neo4j_client.get_session() as session:
        repo_nodes_query = """
            MATCH (n {project_id: $proj_id, user_id: $user_id})
            WHERE (n:Repository OR n:Directory OR n:File OR n:Class OR n:Function OR n:Endpoint)
            RETURN n.id AS id, labels(n)[0] AS type, n.name AS name, n.path AS path,
                   n.language AS language, n.line_count AS lines, n.method AS method
            LIMIT 150
        """
        rn_res = session.run(repo_nodes_query, proj_id=proj_id, user_id=user_id)
        repo_nodes = []
        node_id_set = set()
        for r in rn_res:
            nid = r["id"]
            node_id_set.add(nid)
            repo_nodes.append(
                {
                    "id": nid,
                    "type": r["type"],
                    "label": r["name"] or (r["path"].split("/")[-1] if r.get("path") else r["type"]),
                    "path": r.get("path") or "",
                    "language": r.get("language") or "",
                    "lines": r.get("lines") or 0,
                    "method": r.get("method") or "",
                }
            )

        repo_edges = []
        if node_id_set:
            re_res = session.run(
                """
                MATCH (a)-[rel:CONTAINS|DEFINES|HAS_METHOD|CALLS|IMPORTS|IMPLEMENTED_BY]->(b)
                WHERE a.id IN $ids AND b.id IN $ids AND a.user_id = $user_id AND b.user_id = $user_id
                RETURN a.id AS source, b.id AS target, type(rel) AS type
                LIMIT 250
                """,
                ids=list(node_id_set),
                user_id=user_id,
            )
            repo_edges = [
                {"source": r["source"], "target": r["target"], "type": r["type"]}
                for r in re_res
            ]

        doc_nodes_query = """
            MATCH (n {user_id: $user_id})
            WHERE (n:Project OR n:Document OR n:DocumentChunk)
              AND (n.project_id = $proj_id OR n.id = $proj_id)
            RETURN n.id AS id, labels(n)[0] AS type, n.name AS name, n.filename AS filename,
                   n.header AS header, n.chunk_index AS chunk_index, n.text AS text
            LIMIT 100
        """
        dn_res = session.run(doc_nodes_query, proj_id=proj_id, user_id=user_id)
        doc_nodes = []
        doc_id_set = set()
        for r in dn_res:
            nid = r["id"]
            doc_id_set.add(nid)
            label = (
                r["name"]
                or r["filename"]
                or (f"Chunk #{r['chunk_index']}" if r.get("chunk_index") is not None else r["type"])
            )
            doc_nodes.append(
                {
                    "id": nid,
                    "type": r["type"],
                    "label": label,
                    "header": r.get("header") or "",
                    "chunk_index": r.get("chunk_index"),
                    "text_snippet": (r.get("text") or "")[:180],
                }
            )

        doc_edges = []
        if doc_id_set:
            de_res = session.run(
                """
                MATCH (a)-[rel:BELONGS_TO|HAS_CHUNK|REFERENCES]->(b)
                WHERE a.id IN $ids AND b.id IN $ids AND a.user_id = $user_id AND b.user_id = $user_id
                RETURN a.id AS source, b.id AS target, type(rel) AS type
                LIMIT 150
                """,
                ids=list(doc_id_set),
                user_id=user_id,
            )
            doc_edges = [
                {"source": r["source"], "target": r["target"], "type": r["type"]}
                for r in de_res
            ]

        return {
            "project_id": proj_id,
            "repository_graph": {
                "nodes": repo_nodes,
                "edges": repo_edges,
                "node_count": len(repo_nodes),
                "edge_count": len(repo_edges),
            },
            "document_graph": {
                "nodes": doc_nodes,
                "edges": doc_edges,
                "node_count": len(doc_nodes),
                "edge_count": len(doc_edges),
            },
        }
