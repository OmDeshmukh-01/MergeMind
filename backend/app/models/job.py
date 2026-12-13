"""
ProcessingJob ORM model for SQLAlchemy.
Table: processing_jobs — persists repository indexing job status strictly scoped by user_id.
"""

from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from app.database import Base


class ProcessingJob(Base):
    __tablename__ = "processing_jobs"

    id = Column(String, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    project_id = Column(String, nullable=False, index=True)
    repository_url = Column(String, nullable=False, index=True)
    project_name = Column(String, nullable=False, default="")
    status = Column(String, nullable=False, default="QUEUED")
    progress = Column(Integer, default=0)
    files_discovered = Column(Integer, default=0)
    files_processed = Column(Integer, default=0)
    nodes_created = Column(Integer, default=0)
    relationships_created = Column(Integer, default=0)
    prs_discovered = Column(Integer, default=0)
    errors_json = Column(Text, default="[]")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    user = relationship("User", back_populates="jobs")
