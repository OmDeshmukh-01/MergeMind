import json
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from github import Github

from app.agent.orchestrator import run_agent_for_pr
from app.core.config import settings
from app.core.security import decrypt_secret, redact_secrets
from app.database import SessionLocal
from app.graph.constraints import setup_constraints
from app.graph.neo4j_client import neo4j_client
from app.graph.node_builder import NodeBuilder
from app.graph.relationship_builder import RelationshipBuilder
from app.ingestion.repository_manager import repository_manager
from app.ingestion.scanner import RepositoryScanner
from app.models.code_entities import (
    ClassModel,
    DirectoryModel,
    EndpointModel,
    FileModel,
    FunctionModel,
    PullRequestModel,
)
from app.models.job import ProcessingJob
from app.models.project import Project
from app.parsers.python_parser import PythonASTParser

# In-memory dictionary to track live job statuses (strictly scoped by user_id when read)
indexing_jobs: dict = {}
# Deprecated global cache kept empty/unused for backward compatibility
repo_tokens: dict = {}


class IndexingPipeline:
    def __init__(self):
        self.nb = NodeBuilder()
        self.rb = RelationshipBuilder()

    def start_job(
        self,
        repo_url: str,
        github_token: str = None,
        project_id: str = "",
        user_id: int = None,
        project_name: str = "",
    ) -> str:
        if user_id is None:
            raise ValueError("user_id is required to start an isolated indexing job.")

        job_id = str(uuid.uuid4())
        job_state = {
            "job_id": job_id,
            "status": "QUEUED",
            "repository_url": repo_url,
            "project_id": project_id,
            "user_id": user_id,
            "project_name": project_name,
            "progress": 0,
            "files_discovered": 0,
            "files_processed": 0,
            "nodes_created": 0,
            "relationships_created": 0,
            "prs_discovered": 0,
            "errors": [],
        }
        indexing_jobs[job_id] = job_state

        try:
            with SessionLocal() as db:
                db.add(
                    ProcessingJob(
                        id=job_id,
                        user_id=user_id,
                        project_id=project_id,
                        repository_url=repo_url,
                        project_name=project_name,
                        status="QUEUED",
                        progress=0,
                    )
                )
                db.commit()
        except Exception as db_err:
            print(f"[Indexing] Job create DB warning: {db_err}")

        thread = threading.Thread(
            target=self._run_pipeline,
            args=(job_id, repo_url, github_token, project_id, user_id, project_name),
            daemon=True,
        )
        thread.start()
        return job_id

    def get_job_status(self, job_id: str, user_id: int):
        job = indexing_jobs.get(job_id)
        if job and job.get("user_id") == user_id:
            return job
        with SessionLocal() as db:
            row = (
                db.query(ProcessingJob)
                .filter(ProcessingJob.id == job_id, ProcessingJob.user_id == user_id)
                .first()
            )
            if not row:
                return None
            return self._serialize_job_row(row)

    @staticmethod
    def _serialize_job_row(row: ProcessingJob) -> dict:
        try:
            errors = json.loads(row.errors_json or "[]")
        except Exception:
            errors = []
        return {
            "job_id": row.id,
            "status": row.status,
            "repository_url": row.repository_url,
            "project_id": row.project_id,
            "user_id": row.user_id,
            "project_name": row.project_name,
            "progress": row.progress,
            "files_discovered": row.files_discovered,
            "files_processed": row.files_processed,
            "nodes_created": row.nodes_created,
            "relationships_created": row.relationships_created,
            "prs_discovered": row.prs_discovered,
            "errors": errors,
        }

    def _update_job(self, job_id: str, **kwargs):
        if job_id in indexing_jobs:
            indexing_jobs[job_id].update(kwargs)
        try:
            with SessionLocal() as db:
                row = db.query(ProcessingJob).filter(ProcessingJob.id == job_id).first()
                if row:
                    for key in (
                        "status",
                        "progress",
                        "files_discovered",
                        "files_processed",
                        "nodes_created",
                        "relationships_created",
                        "prs_discovered",
                    ):
                        if key in kwargs:
                            setattr(row, key, kwargs[key])
                    if "errors" in kwargs:
                        row.errors_json = json.dumps(kwargs["errors"])
                    db.commit()
        except Exception:
            pass

    def _run_pipeline(
        self,
        job_id: str,
        repo_url: str,
        github_token: str = None,
        project_id: str = "",
        user_id: int = None,
        project_name: str = "",
    ):
        try:
            self._update_job(job_id, status="CLONING", progress=10)
            repo_data = repository_manager.process_repository(
                repo_url,
                github_token,
                user_id=user_id,
                project_id=project_id,
            )
            local_path = repo_data["local_path"]
            repo_info = repo_data["info"]
            repo_full_name = repo_info["full_name"]

            if not project_id:
                clean_name = repo_info["name"].replace(" ", "_")
                project_id = f"proj_{user_id}_{clean_name}"

            p_name = project_name or repo_info["name"]

            neo4j_client.connect()
            setup_constraints()

            repo_id = f"repo:{project_id}"
            self.nb.create_repository(
                repo_id=repo_id,
                name=p_name,
                url=repo_url,
                project_id=project_id,
                user_id=user_id,
            )
            self._update_job(job_id, nodes_created=1)

            self._update_job(job_id, status="SCANNING", progress=30)
            scanner = RepositoryScanner(local_path)
            scan_result = scanner.scan()

            dirs = scan_result["directories"]
            files = scan_result["files"]
            self._update_job(job_id, files_discovered=len(files), status="ANALYZING", progress=40)

            nodes_created = 1
            rels_created = 0

            for d in dirs:
                dir_id = f"dir:{project_id}:{d['path']}"
                self.nb.create_directory(
                    DirectoryModel(
                        id=dir_id,
                        repository_id=repo_id,
                        project_id=project_id,
                        user_id=user_id,
                        path=d["path"],
                        name=d["name"],
                    )
                )
                nodes_created += 1

                parent_path = str(Path(d["path"]).parent).replace("\\", "/")
                if parent_path == ".":
                    self.rb.link_repository_to_directory(repo_id, dir_id)
                else:
                    self.rb.link_directory_to_directory(f"dir:{project_id}:{parent_path}", dir_id)
                rels_created += 1

            processed = 0
            total_files = max(len(files), 1)
            for f in files:
                file_id = f"file:{project_id}:{f['path']}"
                file_model = FileModel(
                    id=file_id,
                    repository_id=repo_id,
                    project_id=project_id,
                    user_id=user_id,
                    path=f["path"],
                    name=f["name"],
                    extension=f["extension"],
                    language=f["language"],
                    size_bytes=f["size_bytes"],
                    line_count=0,
                    hash=f.get("hash", ""),
                    last_modified=f["last_modified"],
                )
                self.nb.create_file(file_model)
                nodes_created += 1

                parent_path = str(Path(f["path"]).parent).replace("\\", "/")
                if parent_path == ".":
                    self.rb.link_repository_to_file(repo_id, file_id)
                else:
                    self.rb.link_directory_to_file(f"dir:{project_id}:{parent_path}", file_id)
                rels_created += 1

                if f["language"] == "python":
                    try:
                        with open(f["absolute_path"], "r", encoding="utf-8") as src:
                            source_code = src.read()

                        parser = PythonASTParser(source_code, f["path"])
                        parse_result = parser.parse()

                        if "error" not in parse_result:
                            file_model.line_count = parse_result.get("line_count", 0)
                            self.nb.create_file(file_model)

                            for cls in parse_result.get("classes", []):
                                class_id = f"class:{project_id}:{f['path']}:{cls['name']}"
                                self.nb.create_class(
                                    ClassModel(
                                        id=class_id,
                                        name=cls["name"],
                                        file_id=file_id,
                                        project_id=project_id,
                                        user_id=user_id,
                                        start_line=cls["start_line"],
                                        end_line=cls["end_line"],
                                        docstring=cls["docstring"],
                                    )
                                )
                                self.rb.link_file_to_class(file_id, class_id)
                                nodes_created += 1
                                rels_created += 1

                                for parent in cls.get("inherits", []):
                                    self.rb.link_class_inherits(
                                        class_id,
                                        parent,
                                        project_id=project_id,
                                        user_id=user_id,
                                    )
                                    rels_created += 1

                            for func in parse_result.get("functions", []):
                                func_id = f"function:{project_id}:{f['path']}:{func['name']}"
                                class_name = func.get("class_name")
                                class_id = f"class:{project_id}:{f['path']}:{class_name}" if class_name else None

                                self.nb.create_function(
                                    FunctionModel(
                                        id=func_id,
                                        name=func["name"],
                                        file_id=file_id,
                                        class_id=class_id,
                                        project_id=project_id,
                                        user_id=user_id,
                                        start_line=func["start_line"],
                                        end_line=func["end_line"],
                                        docstring=func["docstring"],
                                        is_async=func.get("is_async", False),
                                    )
                                )
                                nodes_created += 1

                                if class_id:
                                    self.rb.link_class_to_method(class_id, func_id)
                                else:
                                    self.rb.link_file_to_function(file_id, func_id)
                                rels_created += 1

                                if func.get("is_endpoint"):
                                    endpoint_id = f"endpoint:{project_id}:{func['endpoint_method']}:{func['endpoint_path']}"
                                    self.nb.create_endpoint(
                                        EndpointModel(
                                            id=endpoint_id,
                                            method=func["endpoint_method"],
                                            path=func["endpoint_path"],
                                            file_id=file_id,
                                            function_id=func_id,
                                            project_id=project_id,
                                            user_id=user_id,
                                        )
                                    )
                                    self.rb.link_endpoint_to_function(endpoint_id, func_id)
                                    nodes_created += 1
                                    rels_created += 1

                            for imp in parse_result.get("imports", []):
                                self.rb.link_file_imports_module(
                                    file_id,
                                    imp["module"],
                                    project_id=project_id,
                                    user_id=user_id,
                                )
                                rels_created += 1
                    except Exception as e:
                        if job_id in indexing_jobs:
                            indexing_jobs[job_id]["errors"].append(
                                {"file": f["path"], "error": redact_secrets(str(e))}
                            )

                processed += 1
                if processed % 10 == 0 or processed == len(files):
                    self._update_job(
                        job_id,
                        files_processed=processed,
                        nodes_created=nodes_created,
                        relationships_created=rels_created,
                        progress=40 + int((processed / total_files) * 45),
                    )

            # Pull Request discovery scoped strictly to this user's token and project
            token_to_use = github_token
            if not token_to_use:
                with SessionLocal() as db:
                    proj_obj = (
                        db.query(Project)
                        .filter(Project.project_id == project_id, Project.user_id == user_id)
                        .first()
                    )
                    if proj_obj and proj_obj.github_token:
                        token_to_use = decrypt_secret(proj_obj.github_token)

            if token_to_use:
                try:
                    self._update_job(job_id, status="ANALYZING_PRS", progress=88)
                    g = Github(token_to_use)
                    gh_repo = g.get_repo(repo_full_name)
                    open_prs = list(gh_repo.get_pulls(state="open"))
                    self._update_job(job_id, prs_discovered=len(open_prs))

                    for pr in open_prs:
                        pr_id = f"pr:{project_id}:{pr.number}"
                        created_at_ms = int(pr.created_at.timestamp() * 1000) if pr.created_at else 0
                        pr_model = PullRequestModel(
                            id=pr_id,
                            pr_number=pr.number,
                            title=pr.title or f"Pull Request #{pr.number}",
                            author=pr.user.login if pr.user else "unknown",
                            status="OPEN",
                            base_branch=pr.base.ref if pr.base else "",
                            head_branch=pr.head.ref if pr.head else "",
                            repository_id=repo_id,
                            project_id=project_id,
                            user_id=user_id,
                            github_url=pr.html_url or "",
                            created_at=created_at_ms,
                        )
                        self.nb.create_pull_request(pr_model)
                        self.rb.link_pr_to_repository(pr_id, repo_id)

                        try:
                            for pf in pr.get_files():
                                p_file_id = f"file:{project_id}:{pf.filename}"
                                self.rb.link_pr_to_file(pr_id, p_file_id)
                        except Exception:
                            pass

                        with neo4j_client.get_session() as s:
                            s.run(
                                """
                                MATCH (p:PullRequest {id: $pr_id, user_id: $user_id})
                                SET p.agent_status = 'ANALYZING',
                                    p.agent_priority = 'ANALYZING...'
                                """,
                                pr_id=pr_id,
                                user_id=user_id,
                            )

                        t = threading.Thread(
                            target=run_agent_for_pr,
                            args=(repo_full_name, pr.number, token_to_use, project_id, user_id),
                            daemon=True,
                        )
                        t.start()
                except Exception as pr_err:
                    print(f"[Indexing] Notice on PR discovery: {redact_secrets(str(pr_err))}")

            try:
                with SessionLocal() as db:
                    p_obj = (
                        db.query(Project)
                        .filter(Project.project_id == project_id, Project.user_id == user_id)
                        .first()
                    )
                    if p_obj:
                        p_obj.last_indexed_at = datetime.now(timezone.utc)
                        db.commit()
            except Exception as db_e:
                print(f"[Indexing] SQLite update error: {db_e}")

            self._update_job(job_id, status="COMPLETED", progress=100)
        except Exception as e:
            safe_err = redact_secrets(str(e))
            print(f"[Indexing] Job {job_id} failed: {safe_err}")
            self._update_job(job_id, status="FAILED", progress=100, errors=[safe_err])


pipeline = IndexingPipeline()
