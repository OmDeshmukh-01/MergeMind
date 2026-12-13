"""
ProjectDocument ORM model for SQLAlchemy.
Table: project_documents — tracks documents uploaded to each project for strict tenant isolation.
"""

from sqlalchemy import Column, Integer, String, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base


class ProjectDocument(Base):
    __tablename__ = "project_documents"

    id = Column(String, primary_key=True, index=True)  # UUID / doc id
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    project_id = Column(Integer, ForeignKey("projects.id"), nullable=False, index=True)
    filename = Column(String, nullable=False)
    file_type = Column(String, nullable=False)  # 'pdf' or 'md'
    file_size = Column(Integer, default=0)
    storage_path = Column(String, nullable=True)  # User-isolated relative path under backend/data/uploads
    chunk_count = Column(Integer, default=0)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Relationships
    project = relationship("Project", back_populates="documents")
    user = relationship("User", back_populates="documents")
