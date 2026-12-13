import math
import os
import re
import tempfile
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import HTTPException, UploadFile
from langchain_community.document_loaders import PyPDFLoader
from langchain_text_splitters import MarkdownHeaderTextSplitter, RecursiveCharacterTextSplitter
from sentence_transformers import SentenceTransformer

from app.core.config import settings
from app.core.security import safe_resolve_path, sanitize_filename
from app.graph.neo4j_client import neo4j_client

UPLOAD_BASE_DIR = Path(__file__).resolve().parents[2] / "data" / "uploads"
UPLOAD_BASE_DIR.mkdir(parents=True, exist_ok=True)

embedding_model = None


def get_embedding_model():
    global embedding_model
    if embedding_model is None:
        embedding_model = SentenceTransformer("all-MiniLM-L6-v2")
    return embedding_model


def _ensure_vector_index(session):
    try:
        session.run("""
            CREATE VECTOR INDEX document_chunk_index IF NOT EXISTS
            FOR (c:DocumentChunk) ON (c.embedding)
            OPTIONS {indexConfig: {
                `vector.dimensions`: 384,
                `vector.similarity_function`: 'cosine'
            }}
        """)
    except Exception as e:
        print(f"[Vector Index] Notice: {e}")


def _save_isolated_upload(
    content: bytes,
    user_id: int,
    project_id: str,
    doc_id: str,
    original_filename: str,
) -> str:
    """Persist uploaded file inside a strictly user- and project-scoped directory."""
    safe_proj = re.sub(r"[^a-zA-Z0-9._\-]", "_", project_id)
    safe_doc = re.sub(r"[^a-zA-Z0-9._\-]", "_", doc_id)
    safe_name = sanitize_filename(original_filename)

    user_proj_dir = safe_resolve_path(UPLOAD_BASE_DIR, UPLOAD_BASE_DIR / f"user_{user_id}" / safe_proj)
    user_proj_dir.mkdir(parents=True, exist_ok=True)

    target_file = safe_resolve_path(user_proj_dir, user_proj_dir / f"{safe_doc}_{safe_name}")
    target_file.write_bytes(content)

    # Return relative path from UPLOAD_BASE_DIR so internal absolute paths are never exposed
    return str(target_file.relative_to(UPLOAD_BASE_DIR))


async def _read_validated_bytes(file: UploadFile) -> bytes:
    content = await file.read()
    max_bytes = settings.MAX_UPLOAD_MB * 1024 * 1024
    if len(content) == 0:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(content) > max_bytes:
        raise HTTPException(
            status_code=413,
            detail=f"File exceeds maximum allowed size of {settings.MAX_UPLOAD_MB} MB.",
        )
    return content


async def process_pdf(
    file: UploadFile,
    project_id: str,
    user_id: int,
    project_name: str = "MergeMind",
):
    """
    Process an uploaded PDF file, persist it in isolated user storage, generate embeddings,
    and store them strictly isolated by project_id and user_id.
    """
    if user_id is None:
        raise HTTPException(status_code=401, detail="User identity required for document ingestion.")

    content = await _read_validated_bytes(file)
    filename = sanitize_filename(file.filename or "uploaded.pdf")
    doc_id = f"doc:{project_id}:{uuid.uuid4()}"
    rel_storage_path = _save_isolated_upload(content, user_id, project_id, doc_id, filename)

    with tempfile.NamedTemporaryFile(delete=False, suffix=".pdf") as tmp:
        tmp.write(content)
        tmp_path = tmp.name

    try:
        loader = PyPDFLoader(tmp_path)
        documents = loader.load()

        text_splitter = RecursiveCharacterTextSplitter(
            chunk_size=1000,
            chunk_overlap=150,
            length_function=len,
        )
        chunks = text_splitter.split_documents(documents)

        model = get_embedding_model()

        with neo4j_client.get_session() as session:
            _ensure_vector_index(session)

            session.run(
                """
                MERGE (p:Project {id: $project_id})
                SET p.name = coalesce(p.name, $project_name),
                    p.user_id = $user_id
                CREATE (d:Document {
                    id: $doc_id,
                    filename: $filename,
                    project_id: $project_id,
                    user_id: $user_id,
                    project_name: $project_name,
                    doc_type: 'pdf',
                    chunk_count: $chunk_count,
                    created_at: timestamp()
                })
                MERGE (d)-[:BELONGS_TO]->(p)
                """,
                project_id=project_id,
                user_id=user_id,
                project_name=project_name,
                doc_id=doc_id,
                filename=filename,
                chunk_count=len(chunks),
            )

            stored_chunks = 0
            for i, chunk in enumerate(chunks):
                chunk_text = chunk.page_content.strip()
                if not chunk_text:
                    continue
                embedding = model.encode(chunk_text).tolist()
                chunk_id = f"chunk:{project_id}:{doc_id}_{i}"

                session.run(
                    """
                    MATCH (d:Document {id: $doc_id, user_id: $user_id})
                    CREATE (c:DocumentChunk {
                        id: $chunk_id,
                        doc_id: $doc_id,
                        project_id: $project_id,
                        user_id: $user_id,
                        filename: $filename,
                        text: $text,
                        page_number: $page_number,
                        chunk_index: $chunk_index,
                        embedding: $embedding
                    })
                    CREATE (d)-[:HAS_CHUNK]->(c)
                    """,
                    doc_id=doc_id,
                    chunk_id=chunk_id,
                    project_id=project_id,
                    user_id=user_id,
                    filename=filename,
                    text=chunk_text,
                    page_number=chunk.metadata.get("page", 0),
                    chunk_index=i,
                    embedding=embedding,
                )
                stored_chunks += 1

        return {
            "status": "success",
            "chunks_processed": stored_chunks,
            "doc_id": doc_id,
            "filename": filename,
            "project_id": project_id,
            "file_size": len(content),
            "storage_path": rel_storage_path,
        }
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)


async def process_markdown(
    file: UploadFile,
    project_id: str,
    user_id: int,
    project_name: str = "MergeMind",
):
    """
    Process an uploaded .md file — persist isolated file, chunk by headings, embed,
    and store in Neo4j strictly isolated by project_id and user_id.
    """
    if user_id is None:
        raise HTTPException(status_code=401, detail="User identity required for document ingestion.")

    content = await _read_validated_bytes(file)
    md_text = content.decode("utf-8", errors="replace")
    filename = sanitize_filename(file.filename or "uploaded.md")
    doc_id = f"doc:{project_id}:{uuid.uuid4()}"
    rel_storage_path = _save_isolated_upload(content, user_id, project_id, doc_id, filename)

    headers_to_split_on = [
        ("#", "Header1"),
        ("##", "Header2"),
        ("###", "Header3"),
    ]
    md_splitter = MarkdownHeaderTextSplitter(
        headers_to_split_on=headers_to_split_on,
        strip_headers=False,
    )
    md_docs = md_splitter.split_text(md_text)

    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000,
        chunk_overlap=150,
        length_function=len,
    )
    chunks = text_splitter.split_documents(md_docs)
    if not chunks and md_text.strip():
        chunks = text_splitter.create_documents([md_text])

    model = get_embedding_model()

    with neo4j_client.get_session() as session:
        _ensure_vector_index(session)

        session.run(
            """
            MERGE (p:Project {id: $project_id})
            SET p.name = coalesce(p.name, $project_name),
                p.user_id = $user_id
            CREATE (d:Document {
                id: $doc_id,
                filename: $filename,
                project_id: $project_id,
                user_id: $user_id,
                project_name: $project_name,
                doc_type: 'markdown',
                chunk_count: $chunk_count,
                created_at: timestamp()
            })
            MERGE (d)-[:BELONGS_TO]->(p)
            """,
            project_id=project_id,
            user_id=user_id,
            project_name=project_name,
            doc_id=doc_id,
            filename=filename,
            chunk_count=len(chunks),
        )

        stored_chunks = 0
        for i, chunk in enumerate(chunks):
            chunk_text = chunk.page_content.strip()
            if not chunk_text:
                continue
            embedding = model.encode(chunk_text).tolist()
            chunk_id = f"chunk:{project_id}:{doc_id}_{i}"
            header = " > ".join(
                v for k, v in chunk.metadata.items() if k.startswith("Header")
            )

            session.run(
                """
                MATCH (d:Document {id: $doc_id, user_id: $user_id})
                CREATE (c:DocumentChunk {
                    id: $chunk_id,
                    doc_id: $doc_id,
                    project_id: $project_id,
                    user_id: $user_id,
                    filename: $filename,
                    text: $text,
                    header: $header,
                    chunk_index: $chunk_index,
                    embedding: $embedding
                })
                CREATE (d)-[:HAS_CHUNK]->(c)
                """,
                doc_id=doc_id,
                chunk_id=chunk_id,
                project_id=project_id,
                user_id=user_id,
                filename=filename,
                text=chunk_text,
                header=header,
                chunk_index=i,
                embedding=embedding,
            )
            stored_chunks += 1

    return {
        "status": "success",
        "chunks_processed": stored_chunks,
        "doc_id": doc_id,
        "filename": filename,
        "project_id": project_id,
        "file_size": len(content),
        "storage_path": rel_storage_path,
    }


def _cosine_sim(a: List[float], b: List[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def query_rag_chunks(
    query_text: str,
    project_id: str,
    user_id: Optional[int] = None,
    top_k: int = 5,
) -> List[str]:
    """
    Search document embeddings strictly isolated to the given project_id AND user_id.
    Fails closed when user_id or project_id is missing to prevent cross-tenant leakage.
    """
    if not query_text or not project_id or user_id is None:
        return []

    try:
        model = get_embedding_model()
        query_embedding = model.encode(query_text).tolist()

        with neo4j_client.get_session() as session:
            # 1. Fast vector index query followed by strict tenant predicate (never OR IS NULL)
            cypher = """
                CALL db.index.vector.queryNodes('document_chunk_index', 100, $emb)
                YIELD node, score
                WHERE node.project_id = $project_id AND node.user_id = $user_id
                RETURN node.text AS text, node.header AS header, node.filename AS filename, score
                ORDER BY score DESC
                LIMIT $top_k
            """
            result = list(
                session.run(
                    cypher,
                    emb=query_embedding,
                    project_id=project_id,
                    user_id=user_id,
                    top_k=top_k,
                )
            )

            # 2. If global top-100 was crowded by other tenants, compute exact cosine
            # strictly inside this user's own project chunks.
            if len(result) < top_k:
                tenant_rows = list(
                    session.run(
                        """
                        MATCH (c:DocumentChunk {project_id: $project_id, user_id: $user_id})
                        WHERE c.embedding IS NOT NULL
                        RETURN c.text AS text, c.header AS header, c.filename AS filename, c.embedding AS embedding
                        LIMIT 300
                        """,
                        project_id=project_id,
                        user_id=user_id,
                    )
                )
                scored = []
                for row in tenant_rows:
                    sim = _cosine_sim(query_embedding, row["embedding"])
                    scored.append(
                        {
                            "text": row["text"],
                            "header": row.get("header"),
                            "filename": row.get("filename"),
                            "score": sim,
                        }
                    )
                scored.sort(key=lambda x: x["score"], reverse=True)
                result = scored[:top_k]

            chunks = []
            for r in result:
                txt = r["text"]
                hdr = r.get("header")
                fname = r.get("filename")
                prefix = f"[{fname}{' > ' + hdr if hdr else ''}]:\n" if fname else ""
                chunks.append(f"{prefix}{txt}")
            return chunks
    except Exception as e:
        print(f"[RAG Query] Notice: {e}")
        return []


def get_document_chunks_preview(doc_id: str, user_id: int, limit: int = 20) -> List[dict]:
    """Retrieve chunk previews strictly owned by user_id."""
    if not doc_id or user_id is None:
        return []
    with neo4j_client.get_session() as session:
        rows = session.run(
            """
            MATCH (c:DocumentChunk {doc_id: $doc_id, user_id: $user_id})
            RETURN c.chunk_index AS chunk_index, c.header AS header, c.text AS text, c.page_number AS page_number
            ORDER BY c.chunk_index ASC
            LIMIT $limit
            """,
            doc_id=doc_id,
            user_id=user_id,
            limit=limit,
        )
        return [
            {
                "chunk_index": r["chunk_index"],
                "header": r.get("header") or "",
                "page_number": r.get("page_number"),
                "text": r["text"],
            }
            for r in rows
        ]


def delete_document_from_neo4j(doc_id: str, user_id: int) -> None:
    """Delete Document and its DocumentChunks strictly matching doc_id and user_id."""
    if not doc_id or user_id is None:
        return
    with neo4j_client.get_session() as session:
        session.run(
            """
            MATCH (d:Document {id: $doc_id, user_id: $user_id})
            OPTIONAL MATCH (d)-[:HAS_CHUNK]->(c:DocumentChunk {user_id: $user_id})
            DETACH DELETE c, d
            """,
            doc_id=doc_id,
            user_id=user_id,
        )
