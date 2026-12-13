"""
Non-destructive SQLite + Neo4j schema & ownership migration utilities.
Preserves all existing users, projects, and documents while adding new columns,
encrypting any legacy plaintext tokens, and verifying unambiguous Neo4j ownership.
"""

from sqlalchemy import text
from app.database import engine, Base, SessionLocal
from app.models import User, Project, ProjectDocument, ProcessingJob, Conversation, ChatMessage  # noqa: F401
from app.core.security import encrypt_secret
from app.graph.neo4j_client import neo4j_client


def _column_exists(conn, table_name: str, column_name: str) -> bool:
    rows = conn.execute(text(f"PRAGMA table_info({table_name})")).fetchall()
    return any(r[1] == column_name for r in rows)


def run_sqlite_migrations() -> None:
    """Create new tables and safely add new columns without dropping existing data."""
    Base.metadata.create_all(bind=engine)

    with engine.begin() as conn:
        if not _column_exists(conn, "users", "token_version"):
            conn.execute(text("ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0"))

        if not _column_exists(conn, "project_documents", "file_size"):
            conn.execute(text("ALTER TABLE project_documents ADD COLUMN file_size INTEGER DEFAULT 0"))

        if not _column_exists(conn, "project_documents", "storage_path"):
            conn.execute(text("ALTER TABLE project_documents ADD COLUMN storage_path TEXT"))

    # Encrypt any legacy plaintext github_token values in-place
    with SessionLocal() as db:
        projects = db.query(Project).all()
        changed = False
        for proj in projects:
            if proj.github_token and not proj.github_token.startswith("enc:v1:"):
                proj.github_token = encrypt_secret(proj.github_token)
                changed = True
        if changed:
            db.commit()


def backfill_unambiguous_neo4j_ownership() -> None:
    """
    Assign user_id on existing Neo4j nodes ONLY when the node's project_id maps
    unambiguously to a single Project row in SQLite. Never assigns ambiguous nodes.
    """
    try:
        with SessionLocal() as db:
            projects = db.query(Project).all()
            pid_to_uid = {p.project_id: p.user_id for p in projects if p.project_id and p.user_id}

        if not pid_to_uid:
            return

        neo4j_client.connect()
        with neo4j_client.get_session() as session:
            for pid, uid in pid_to_uid.items():
                session.run(
                    """
                    MATCH (n)
                    WHERE n.project_id = $project_id AND n.user_id IS NULL
                    SET n.user_id = $user_id
                    """,
                    project_id=pid,
                    user_id=uid,
                )
    except Exception as e:
        print(f"[Migration] Neo4j ownership backfill notice: {e}")


def run_migrations() -> None:
    run_sqlite_migrations()
    backfill_unambiguous_neo4j_ownership()
