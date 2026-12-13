"""
AI Assistant & Chat API — /api/chat
Strictly tenant-isolated conversations, messages, RAG retrieval, and Neo4j graph context.
"""

import json
import uuid
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from langchain_core.messages import HumanMessage, SystemMessage
from langchain_ollama import ChatOllama
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.brain import get_owned_project
from app.core.auth import get_current_user
from app.core.config import settings
from app.database import get_db
from app.graph.neo4j_client import neo4j_client
from app.ingestion.pdf_processor import query_rag_chunks
from app.models.chat import ChatMessage, Conversation
from app.models.user import User

router = APIRouter()


class ConversationCreateRequest(BaseModel):
    project_id: Optional[str] = None
    title: Optional[str] = Field(default="New Conversation", max_length=120)


class MessageSendRequest(BaseModel):
    content: str = Field(..., min_length=1, max_length=4000)


def _get_owned_conversation(db: Session, conv_id: str, user_id: int) -> Conversation:
    conv = (
        db.query(Conversation)
        .filter(Conversation.id == conv_id, Conversation.user_id == user_id)
        .first()
    )
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conv


def _query_tenant_graph_context(question: str, project_id: str, user_id: int) -> List[str]:
    """Retrieve matching files, classes, functions, and PRs strictly owned by user_id & project_id."""
    if not project_id or user_id is None:
        return []
    tokens = [t.lower() for t in question.split() if len(t) >= 3][:6]
    results = []
    try:
        with neo4j_client.get_session() as session:
            rows = session.run(
                """
                MATCH (n {project_id: $project_id, user_id: $user_id})
                WHERE n:File OR n:Class OR n:Function OR n:PullRequest
                RETURN labels(n)[0] AS label, n.name AS name, n.path AS path,
                       n.title AS title, n.pr_number AS pr_number, n.agent_priority AS priority
                LIMIT 100
                """,
                project_id=project_id,
                user_id=user_id,
            )
            matched = []
            fallback = []
            for r in rows:
                lbl = r["label"]
                desc = (
                    f"PR #{r['pr_number']}: {r['title']} (priority={r.get('priority') or 'N/A'})"
                    if lbl == "PullRequest"
                    else f"{lbl}: {r.get('path') or r.get('name') or ''}"
                )
                if any(tok in desc.lower() for tok in tokens):
                    matched.append(desc)
                elif len(fallback) < 8:
                    fallback.append(desc)
            results = (matched or fallback)[:10]
    except Exception as e:
        print(f"[Chat Graph Context] Notice: {e}")
    return results


@router.get("/conversations")
async def list_conversations(
    project_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    q = db.query(Conversation).filter(Conversation.user_id == current_user.id)
    if project_id:
        get_owned_project(db, current_user.id, project_id=project_id)
        q = q.filter(Conversation.project_id == project_id)
    convs = q.order_by(Conversation.updated_at.desc(), Conversation.created_at.desc()).all()
    return [
        {
            "id": c.id,
            "project_id": c.project_id,
            "title": c.title,
            "created_at": c.created_at.isoformat() if c.created_at else "",
            "updated_at": c.updated_at.isoformat() if c.updated_at else "",
        }
        for c in convs
    ]


@router.post("/conversations")
async def create_conversation(
    req: ConversationCreateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    resolved_project_id = None
    if req.project_id:
        proj = get_owned_project(db, current_user.id, project_id=req.project_id)
        resolved_project_id = proj.project_id

    conv = Conversation(
        id=str(uuid.uuid4()),
        user_id=current_user.id,
        project_id=resolved_project_id,
        title=(req.title or "New Conversation").strip(),
    )
    db.add(conv)
    db.commit()
    db.refresh(conv)
    return {
        "id": conv.id,
        "project_id": conv.project_id,
        "title": conv.title,
        "created_at": conv.created_at.isoformat() if conv.created_at else "",
    }


@router.get("/conversations/{conv_id}")
async def get_conversation(
    conv_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    conv = _get_owned_conversation(db, conv_id, current_user.id)
    msgs = (
        db.query(ChatMessage)
        .filter(ChatMessage.conversation_id == conv.id, ChatMessage.user_id == current_user.id)
        .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        .all()
    )
    return {
        "id": conv.id,
        "project_id": conv.project_id,
        "title": conv.title,
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "sources": json.loads(m.sources_json or "[]"),
                "created_at": m.created_at.isoformat() if m.created_at else "",
            }
            for m in msgs
        ],
    }


@router.delete("/conversations/{conv_id}")
async def delete_conversation(
    conv_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    conv = _get_owned_conversation(db, conv_id, current_user.id)
    db.delete(conv)
    db.commit()
    return {"status": "deleted", "id": conv_id}


@router.post("/conversations/{conv_id}/messages")
async def send_message(
    conv_id: str,
    req: MessageSendRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    conv = _get_owned_conversation(db, conv_id, current_user.id)
    user_text = req.content.strip()

    # Auto-title first user prompt
    if conv.title == "New Conversation":
        conv.title = user_text[:60] + ("..." if len(user_text) > 60 else "")

    user_msg = ChatMessage(
        conversation_id=conv.id,
        user_id=current_user.id,
        role="user",
        content=user_text,
        sources_json="[]",
    )
    db.add(user_msg)
    db.commit()
    db.refresh(user_msg)

    # Strictly tenant-isolated RAG + Graph retrieval
    rag_chunks: List[str] = []
    graph_items: List[str] = []
    if conv.project_id:
        proj = get_owned_project(db, current_user.id, project_id=conv.project_id)
        rag_chunks = query_rag_chunks(
            query_text=user_text,
            project_id=proj.project_id,
            user_id=current_user.id,
            top_k=5,
        )
        graph_items = _query_tenant_graph_context(user_text, proj.project_id, current_user.id)

    sources = []
    for ch in rag_chunks:
        header_line = ch.split("\n", 1)[0].strip("[] :")
        if header_line and header_line not in sources:
            sources.append(header_line)
    for g_item in graph_items[:4]:
        if g_item not in sources:
            sources.append(g_item)

    rag_block = "\n\n---\n\n".join(rag_chunks) if rag_chunks else "No matching documentation chunks."
    graph_block = "\n".join(f"- {g}" for g in graph_items) if graph_items else "No matching codebase entities."

    history_msgs = (
        db.query(ChatMessage)
        .filter(ChatMessage.conversation_id == conv.id, ChatMessage.user_id == current_user.id)
        .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        .limit(12)
        .all()
    )
    history_text = "\n".join(f"{m.role.upper()}: {m.content}" for m in history_msgs[:-1])

    system_prompt = (
        "You are MergeMind AI, a concise, accurate software architecture and pull-request assistant. "
        "Answer strictly using the authenticated user's isolated project context provided below. "
        "If the context does not contain enough information, state what is missing honestly.\n\n"
        f"Codebase Graph Context:\n{graph_block}\n\n"
        f"Documentation RAG Context:\n{rag_block}\n\n"
        f"Recent Conversation:\n{history_text or 'None'}"
    )

    try:
        llm = ChatOllama(model=settings.OLLAMA_MODEL, temperature=0.1)
        reply = llm.invoke([SystemMessage(content=system_prompt), HumanMessage(content=user_text)])
        assistant_text = reply.content.strip()
    except Exception:
        # Graceful grounded fallback if local Ollama service is offline
        if rag_chunks or graph_items:
            parts = ["Based on your isolated project knowledge base:"]
            if graph_items:
                parts.append("\n**Codebase Entities:**\n" + "\n".join(f"- {g}" for g in graph_items[:5]))
            if rag_chunks:
                parts.append("\n**Documentation Excerpts:**\n" + "\n\n".join(c[:350] for c in rag_chunks[:3]))
            parts.append("\n*(Note: Local LLM service is offline, returning grounded retrieval results.)*")
            assistant_text = "\n".join(parts)
        else:
            assistant_text = (
                "No matching project documents or codebase entities were found for your query, "
                "and the local LLM service is currently unavailable. Upload project docs or index a repository first."
            )

    assistant_msg = ChatMessage(
        conversation_id=conv.id,
        user_id=current_user.id,
        role="assistant",
        content=assistant_text,
        sources_json=json.dumps(sources),
    )
    db.add(assistant_msg)
    db.commit()
    db.refresh(assistant_msg)

    return {
        "user_message": {
            "id": user_msg.id,
            "role": user_msg.role,
            "content": user_msg.content,
            "sources": [],
            "created_at": user_msg.created_at.isoformat() if user_msg.created_at else "",
        },
        "assistant_message": {
            "id": assistant_msg.id,
            "role": assistant_msg.role,
            "content": assistant_msg.content,
            "sources": sources,
            "created_at": assistant_msg.created_at.isoformat() if assistant_msg.created_at else "",
        },
    }
