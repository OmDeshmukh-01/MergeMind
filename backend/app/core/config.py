from pydantic_settings import BaseSettings
from pydantic import ConfigDict
from typing import Optional, List


class Settings(BaseSettings):
    NEO4J_URI: str = "bolt://localhost:7687"
    NEO4J_USER: str = "neo4j"
    NEO4J_PASSWORD: str = "mergemindpassword123"
    GITHUB_WEBHOOK_SECRET: str = "mergemind-webhook-secret"
    GITHUB_TOKEN: Optional[str] = None
    JWT_SECRET: str = "mergemind-jwt-secret-key-please-change-in-prod"
    JWT_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    ENCRYPTION_KEY: Optional[str] = None
    WEBHOOK_BASE_URL: Optional[str] = None
    CORS_ORIGINS: str = "http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000"
    MAX_UPLOAD_MB: int = 15
    OLLAMA_MODEL: str = "qwen2.5:7b"

    @property
    def cors_origin_list(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    model_config = ConfigDict(env_file=".env", extra="ignore")


settings = Settings()
