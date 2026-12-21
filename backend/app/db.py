"""PostgreSQL schema shared by the async application and Alembic."""
from pathlib import Path

from dotenv import dotenv_values
from sqlalchemy import (
    Column, DateTime, Identity, Index, BigInteger, MetaData, Table, Text,
    UniqueConstraint, URL, make_url, func,
)
from sqlalchemy.dialects.postgresql import JSONB

from app.core.config import settings


def database_url() -> URL:
    if settings.database_url:
        url = make_url(settings.database_url.get_secret_value())
        if url.get_backend_name() != "postgresql":
            raise ValueError("DATABASE_URL must point to PostgreSQL")
        return url.set(drivername="postgresql+psycopg")
    password = dotenv_values(Path(__file__).resolve().parents[1] / ".env.db").get("POSTGRES_PASSWORD")
    if not password:
        raise RuntimeError("Set DATABASE_URL or run sh backend/local-db.sh")
    return URL.create("postgresql+psycopg", username="morning_brief", password=password,
                      host="127.0.0.1", port=55432, database="morning_brief")


metadata = MetaData()
conversations = Table(
    "ai_conversations", metadata,
    Column("session_id", Text, primary_key=True),
    Column("history", JSONB, nullable=False),
    Column("updated_at", DateTime(timezone=True), server_default=func.now(), nullable=False, index=True),
)
messages = Table(
    "messages", metadata,
    Column("seq", BigInteger, Identity(), primary_key=True),
    Column("account", Text, nullable=False),
    Column("message_id", Text, nullable=False),
    Column("sent_at", DateTime(timezone=True), nullable=False, index=True),
    Column("payload", JSONB, nullable=False),
    UniqueConstraint("account", "message_id"),
    Index("ix_messages_account_time", "account", "sent_at"),
)
briefs = Table(
    "daily_briefs", metadata,
    Column("id", BigInteger, Identity(), primary_key=True),
    Column("account", Text, nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, index=True),
    Column("payload", JSONB, nullable=False),
    Index("ix_daily_briefs_account_time", "account", "created_at"),
)
