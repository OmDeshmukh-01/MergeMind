from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

from app.api.auth import router as auth_router
from app.api.brain import router as brain_router
from app.api.chat import router as chat_router
from app.api.pull_requests import router as prs_router
from app.api.webhooks import router as webhooks_router
from app.core.config import settings
from app.graph.neo4j_client import neo4j_client
from app.migrations import run_migrations

# Run safe non-destructive SQLite & Neo4j migrations on startup
run_migrations()

app = FastAPI(
    title="MergeMind Codebase Brain API",
    description="Multi-tenant repository intelligence, RAG, and pull-request analysis API.",
    version="1.1.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

app.include_router(auth_router, prefix="/api/auth", tags=["auth"])
app.include_router(brain_router, prefix="/api/brain", tags=["brain"])
app.include_router(prs_router, prefix="/api/prs", tags=["prs"])
app.include_router(chat_router, prefix="/api/chat", tags=["chat"])
app.include_router(webhooks_router, prefix="/api/webhooks", tags=["webhooks"])


@app.get("/health")
async def health_check():
    neo4j_ok = False
    try:
        neo4j_client.connect()
        with neo4j_client.get_session() as s:
            s.run("RETURN 1").single()
        neo4j_ok = True
    except Exception:
        neo4j_ok = False
    return {
        "status": "ok" if neo4j_ok else "degraded",
        "service": "Codebase Brain",
        "neo4j": "connected" if neo4j_ok else "unavailable",
    }


if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=True)
