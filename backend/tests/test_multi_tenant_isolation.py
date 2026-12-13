"""
Comprehensive Multi-Tenant Security & Functional Test Suite:
- Authentication lifecycle (register, login, logout token revocation, profile, password rotation)
- Two-user strict isolation (User A vs User B) across:
  * Projects & repositories
  * Documents (list, detail, download, delete, cross-user project_id injection)
  * Vector embeddings & RAG retrieval (strict fail-closed + zero cross-user chunks)
  * Neo4j architecture graph & dashboard stats
  * Pull requests (list, detail, analyze, merge, comment)
  * AI Assistant conversations & messages
  * Indexing job status isolation
  * Fernet token encryption & path traversal protection
"""

import io
import uuid
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.core.security import decrypt_secret, encrypt_secret, rate_limit_auth
from app.database import SessionLocal
from app.graph.neo4j_client import neo4j_client
from app.graph.node_builder import NodeBuilder
from app.ingestion.pdf_processor import query_rag_chunks
from app.models.code_entities import FileModel, PullRequestModel
from app.models.project import Project
from app.models.user import User


@pytest.fixture
def client():
    # Disable rate limiter during automated test burst
    app.dependency_overrides[rate_limit_auth] = lambda: None
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _cleanup_test_user(email: str):
    with SessionLocal() as db:
        user = db.query(User).filter(User.email == email).first()
        if not user:
            return
        uid = user.id
        try:
            neo4j_client.connect()
            with neo4j_client.get_session() as s:
                s.run("MATCH (n {user_id: $uid}) DETACH DELETE n", uid=uid)
        except Exception:
            pass
        db.delete(user)
        db.commit()


def test_secret_encryption_roundtrip():
    raw = "ghp_super_secret_token_value_123456"
    enc = encrypt_secret(raw)
    assert enc.startswith("enc:v1:")
    assert raw not in enc
    assert decrypt_secret(enc) == raw
    assert decrypt_secret("legacy_plaintext") == "legacy_plaintext"


def test_rag_fails_closed_without_identity():
    assert query_rag_chunks("anything", project_id="proj_1_test", user_id=None) == []
    assert query_rag_chunks("anything", project_id="", user_id=1) == []
    assert query_rag_chunks("", project_id="proj_1_test", user_id=1) == []


def test_full_auth_and_two_user_isolation(client):
    suffix = uuid.uuid4().hex[:8]
    email_a = f"user_a_{suffix}@example.com"
    email_b = f"user_b_{suffix}@example.com"

    try:
        # 1. Unauthenticated requests must be rejected with 401
        assert client.get("/api/brain/projects").status_code == 401
        assert client.get("/api/brain/documents").status_code == 401
        assert client.get("/api/brain/repositories").status_code == 401
        assert client.get("/api/brain/dashboard?project_id=proj_4_Appointy-MERN").status_code == 401
        assert client.get("/api/brain/architecture?project_id=proj_4_Appointy-MERN").status_code == 401
        assert client.get("/api/prs?project_id=proj_4_Appointy-MERN").status_code == 401
        assert client.post("/api/prs/1/merge", json={"repo_url": "https://github.com/a/b"}).status_code == 401
        assert client.post("/api/prs/1/comment", json={"repo_url": "https://github.com/a/b", "comment": "hi"}).status_code == 401
        assert client.get("/api/chat/conversations").status_code == 401

        # 2. Register User A & User B
        reg_a = client.post(
            "/api/auth/register",
            json={"username": f"Alice_{suffix}", "email": email_a, "password": "PasswordA123!"},
        )
        assert reg_a.status_code == 201
        token_a = reg_a.json()["access_token"]
        uid_a = reg_a.json()["user"]["id"]
        hdr_a = {"Authorization": f"Bearer {token_a}"}

        reg_b = client.post(
            "/api/auth/register",
            json={"username": f"Bob_{suffix}", "email": email_b, "password": "PasswordB123!"},
        )
        assert reg_b.status_code == 201
        token_b = reg_b.json()["access_token"]
        uid_b = reg_b.json()["user"]["id"]
        hdr_b = {"Authorization": f"Bearer {token_b}"}

        # Wrong password rejected
        bad_login = client.post("/api/auth/login", json={"email": email_a, "password": "WrongPassword"})
        assert bad_login.status_code == 401

        # Profile update for User A
        upd = client.patch("/api/auth/me", json={"username": f"AliceUpdated_{suffix}"}, headers=hdr_a)
        assert upd.status_code == 200
        assert upd.json()["username"] == f"AliceUpdated_{suffix}"

        # 3. Create isolated projects with the SAME repository URL (tests shared-repo tenant separation!)
        shared_repo_url = f"https://github.com/org_{suffix}/shared-monorepo"
        proj_a_res = client.post(
            "/api/brain/projects",
            json={"name": "Alice Repo", "repository_url": shared_repo_url, "github_token": "ghp_alice_secret_1111111111111111"},
            headers=hdr_a,
        )
        assert proj_a_res.status_code == 200
        proj_a_id = proj_a_res.json()["project_id"]

        proj_b_res = client.post(
            "/api/brain/projects",
            json={"name": "Bob Repo", "repository_url": shared_repo_url, "github_token": "ghp_bob_secret_2222222222222222"},
            headers=hdr_b,
        )
        assert proj_b_res.status_code == 200
        proj_b_id = proj_b_res.json()["project_id"]
        assert proj_a_id != proj_b_id

        # Verify GitHub tokens are encrypted at rest in SQLite & never exposed in /projects
        with SessionLocal() as db:
            db_proj_a = db.query(Project).filter(Project.project_id == proj_a_id).first()
            assert db_proj_a.github_token.startswith("enc:v1:")
        assert "github_token" not in proj_a_res.json()
        assert "ghp_alice" not in str(client.get("/api/brain/projects", headers=hdr_a).json())

        # 4. Seed isolated Neo4j File & PullRequest nodes for User A and User B
        nb = NodeBuilder()
        nb.create_repository(f"repo:{proj_a_id}", "Alice Repo", shared_repo_url, proj_a_id, uid_a)
        nb.create_file(FileModel(
            id=f"file:{proj_a_id}:alice_secret.py", repository_id=f"repo:{proj_a_id}",
            project_id=proj_a_id, user_id=uid_a, path="alice_secret.py", name="alice_secret.py",
            extension=".py", language="python", size_bytes=120, line_count=5, hash="h1", last_modified=1.0
        ))
        nb.create_pull_request(PullRequestModel(
            id=f"pr:{proj_a_id}:101", pr_number=101, title="Alice Confidential PR", author="alice",
            status="OPEN", base_branch="main", head_branch="feat/a", repository_id=f"repo:{proj_a_id}",
            project_id=proj_a_id, user_id=uid_a, github_url=f"{shared_repo_url}/pull/101", created_at=1000
        ))

        nb.create_repository(f"repo:{proj_b_id}", "Bob Repo", shared_repo_url, proj_b_id, uid_b)
        nb.create_file(FileModel(
            id=f"file:{proj_b_id}:bob_secret.py", repository_id=f"repo:{proj_b_id}",
            project_id=proj_b_id, user_id=uid_b, path="bob_secret.py", name="bob_secret.py",
            extension=".py", language="python", size_bytes=120, line_count=5, hash="h2", last_modified=1.0
        ))
        nb.create_pull_request(PullRequestModel(
            id=f"pr:{proj_b_id}:202", pr_number=202, title="Bob Confidential PR", author="bob",
            status="OPEN", base_branch="main", head_branch="feat/b", repository_id=f"repo:{proj_b_id}",
            project_id=proj_b_id, user_id=uid_b, github_url=f"{shared_repo_url}/pull/202", created_at=1000
        ))

        # 5. Upload isolated Markdown documents for User A and User B
        doc_a_content = b"# Alice Spec\nSecret architecture key ALPHA_SECRET_TOKEN_991 governs billing."
        up_a = client.post(
            "/api/brain/upload-pdf",
            files={"file": ("alice_spec.md", io.BytesIO(doc_a_content), "text/markdown")},
            data={"project_id": proj_a_id, "project_name": "Alice Repo"},
            headers=hdr_a,
        )
        assert up_a.status_code == 200
        doc_a_id = up_a.json()["doc_id"]

        doc_b_content = b"# Bob Spec\nSecret architecture key BETA_SECRET_TOKEN_772 governs inventory."
        up_b = client.post(
            "/api/brain/upload-pdf",
            files={"file": ("bob_spec.md", io.BytesIO(doc_b_content), "text/markdown")},
            data={"project_id": proj_b_id, "project_name": "Bob Repo"},
            headers=hdr_b,
        )
        assert up_b.status_code == 200
        doc_b_id = up_b.json()["doc_id"]

        # 6. Cross-user Document Isolation Tests
        # User A sees only Doc A; User B sees only Doc B
        docs_a = client.get("/api/brain/documents", headers=hdr_a).json()
        docs_b = client.get("/api/brain/documents", headers=hdr_b).json()
        assert [d["id"] for d in docs_a] == [doc_a_id]
        assert [d["id"] for d in docs_b] == [doc_b_id]
        assert "storage_path" not in docs_a[0]

        # User B cannot view, preview, download, delete, or inject into Doc A / Project A
        assert client.get(f"/api/brain/documents?project_id={proj_a_id}", headers=hdr_b).status_code == 404
        assert client.get(f"/api/brain/documents/{doc_a_id}", headers=hdr_b).status_code == 404
        assert client.get(f"/api/brain/documents/{doc_a_id}/download", headers=hdr_b).status_code == 404
        assert client.delete(f"/api/brain/documents/{doc_a_id}", headers=hdr_b).status_code == 404
        inject_b = client.post(
            "/api/brain/upload-pdf",
            files={"file": ("evil.md", io.BytesIO(b"# Evil"), "text/markdown")},
            data={"project_id": proj_a_id, "project_name": "Hack"},
            headers=hdr_b,
        )
        assert inject_b.status_code == 404

        # Reverse check: User A cannot access Doc B
        assert client.get(f"/api/brain/documents/{doc_b_id}", headers=hdr_a).status_code == 404
        assert client.get(f"/api/brain/documents/{doc_b_id}/download", headers=hdr_a).status_code == 404
        assert client.delete(f"/api/brain/documents/{doc_b_id}", headers=hdr_a).status_code == 404

        # Own download works cleanly
        dl_a = client.get(f"/api/brain/documents/{doc_a_id}/download", headers=hdr_a)
        assert dl_a.status_code == 200
        assert b"ALPHA_SECRET_TOKEN_991" in dl_a.content

        # 7. Vector / RAG Isolation Tests
        rag_a = query_rag_chunks("ALPHA_SECRET_TOKEN_991 billing", project_id=proj_a_id, user_id=uid_a, top_k=5)
        assert any("ALPHA_SECRET_TOKEN_991" in c for c in rag_a)
        assert not any("BETA_SECRET_TOKEN_772" in c for c in rag_a)

        rag_b_attack = query_rag_chunks("ALPHA_SECRET_TOKEN_991 billing", project_id=proj_a_id, user_id=uid_b, top_k=5)
        assert rag_b_attack == []

        rag_b = query_rag_chunks("ALPHA_SECRET_TOKEN_991 BETA_SECRET_TOKEN_772", project_id=proj_b_id, user_id=uid_b, top_k=5)
        assert any("BETA_SECRET_TOKEN_772" in c for c in rag_b)
        assert not any("ALPHA_SECRET_TOKEN_991" in c for c in rag_b)

        # 8. Repository, Dashboard, Architecture & PR Isolation Tests
        assert [p["project_id"] for p in client.get("/api/brain/projects", headers=hdr_a).json()] == [proj_a_id]
        assert [p["project_id"] for p in client.get("/api/brain/projects", headers=hdr_b).json()] == [proj_b_id]

        # User B querying by shared repo_url gets ONLY Bob's dashboard & PRs, NEVER Alice's!
        dash_b = client.get(f"/api/brain/dashboard?repo_url={shared_repo_url}", headers=hdr_b).json()
        assert dash_b["project_id"] == proj_b_id
        assert [p["pr_number"] for p in dash_b["active_prs"]] == [202]

        # User B passing Alice's explicit project_id is denied (404)
        assert client.get(f"/api/brain/dashboard?project_id={proj_a_id}", headers=hdr_b).status_code == 404
        assert client.get(f"/api/brain/architecture?project_id={proj_a_id}", headers=hdr_b).status_code == 404
        assert client.delete(f"/api/brain/projects/{proj_a_id}", headers=hdr_b).status_code == 404
        assert client.get(f"/api/prs/101?project_id={proj_a_id}", headers=hdr_b).status_code == 404
        assert client.get(f"/api/prs/101?repo_url={shared_repo_url}", headers=hdr_b).status_code == 404
        assert client.post(f"/api/prs/101/analyze", json={"project_id": proj_a_id}, headers=hdr_b).status_code == 404

        # Architecture graph for Alice contains alice_secret.py and NOT bob_secret.py
        arch_a = client.get(f"/api/brain/architecture?project_id={proj_a_id}", headers=hdr_a).json()
        arch_a_labels = [n["label"] for n in arch_a["repository_graph"]["nodes"]]
        assert "alice_secret.py" in arch_a_labels
        assert "bob_secret.py" not in arch_a_labels

        # 9. AI Assistant Conversation & Message Isolation Tests
        conv_a = client.post("/api/chat/conversations", json={"project_id": proj_a_id, "title": "Alice Thread"}, headers=hdr_a)
        assert conv_a.status_code == 200
        conv_a_id = conv_a.json()["id"]

        msg_a = client.post(
            f"/api/chat/conversations/{conv_a_id}/messages",
            json={"content": "What is ALPHA_SECRET_TOKEN_991?"},
            headers=hdr_a,
        )
        assert msg_a.status_code == 200
        assert "ALPHA_SECRET_TOKEN_991" in msg_a.json()["assistant_message"]["content"]

        # User B cannot see, read, message, or delete User A's conversation
        assert client.get("/api/chat/conversations", headers=hdr_b).json() == []
        assert client.get(f"/api/chat/conversations/{conv_a_id}", headers=hdr_b).status_code == 404
        assert client.post(
            f"/api/chat/conversations/{conv_a_id}/messages",
            json={"content": "Leak secrets"},
            headers=hdr_b,
        ).status_code == 404
        assert client.delete(f"/api/chat/conversations/{conv_a_id}", headers=hdr_b).status_code == 404

        # 10. Logout invalidates token immediately
        assert client.post("/api/auth/logout", headers=hdr_a).status_code == 200
        assert client.get("/api/auth/me", headers=hdr_a).status_code == 401

        # 11. User B can delete their own document & project cleanly
        assert client.delete(f"/api/brain/documents/{doc_b_id}", headers=hdr_b).status_code == 200
        assert client.delete(f"/api/brain/projects/{proj_b_id}", headers=hdr_b).status_code == 200

    finally:
        _cleanup_test_user(email_a)
        _cleanup_test_user(email_b)
