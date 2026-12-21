"""Integration tests using a temporary schema in the local development database."""
import asyncio
import time
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine, func, select, update
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.schema import CreateSchema, DropSchema

from app import store
from app.api.routes import agents
from app.db import briefs, conversations, database_url, messages, settings
from app.main import app


@pytest.fixture
def database(monkeypatch):
    if settings.database_url:
        pytest.skip("Run against the local Docker database without DATABASE_URL")
    url = database_url()
    schema = "test_" + uuid4().hex
    admin = create_engine(url)
    with admin.begin() as conn:
        conn.execute(CreateSchema(schema))
    try:
        isolated = url.update_query_dict({"options": f"-csearch_path={schema}"})
        monkeypatch.setattr(settings, "database_url", SecretStr(isolated.render_as_string(hide_password=False)))
        monkeypatch.setattr(store, "engine", create_async_engine(isolated))
        config = Config("alembic.ini")
        command.upgrade(config, "head")
        yield
        command.downgrade(config, "base")
    finally:
        with admin.begin() as conn:
            conn.execute(DropSchema(schema, cascade=True))
        admin.dispose()


def test_restart_and_account_isolation(database, monkeypatch):
    row = dict(id="m", chatId="c", timestamp=int(time.time()), group=False,
               chat="Team", sender="Sam", text="Update")
    state = dict(status="ready", account="one", connection="initial", activeSince=0, messages=[row])

    async def whatsapp(action):
        return dict(state)

    monkeypatch.setattr(agents, "command", whatsapp)
    model = AsyncMock(return_value="Summary")
    monkeypatch.setattr(agents, "ask_model", model)
    options = dict(base_url="http://localhost", client=("127.0.0.1", 1234))
    with TestClient(app, **options) as client:
        assert client.get("/health").json()["status"] == "ok"
        response = client.post("/agents/summary", files={"file": ("export.txt", b"21/12/26, 10:00 - A: Hi")})
        session = response.json()["session_id"]
        assert client.get("/agents/live/inbox").json()["messages"] == [row]
        state.update(activeSince=1)
        model.return_value = '{"items":[{"kind":"FYI","title":"Update","detail":"Test","refs":[1]}]}'
        assert client.post("/agents/live/summary").status_code == 200
    state.update(connection="reconnected", messages=[], activeSince=0)
    with TestClient(app, **options) as client:
        model.return_value = "Follow-up"
        question = {"session_id": session, "question": "Who?"}
        assert client.post("/agents/chat", json=question).json()["reply"] == "Follow-up"
        data = client.get("/agents/live/inbox").json()
        assert data["messages"] == [row] and "account" not in data
        assert data["brief"]["connection"] == "reconnected"
        assert data["brief"]["items"][0]["ids"] == ["m"]
        state.update(account="two", connection="other")
        data = client.get("/agents/live/inbox").json()
        assert not data["messages"] and "brief" not in data


def test_retention_and_stale_writes(database):
    async def check():
        try:
            for i in range(21):
                await store.save_conversation(str(i), [("system", "s"), ("human", "h"), ("ai", "a")])
            assert await store.conversation("0") is None
            previous = await store.conversation("20")
            assert await store.append_turn("20", previous, ("human", "q"), "reply")
            assert not await store.append_turn("20", previous, ("human", "q"), "stale")
            for i in range(12):
                await store.save_brief("one", dict(created=datetime.now(UTC).isoformat(), count=i))
            assert len(await store.recent_briefs("one", "c")) == 11
            row = dict(id="a", timestamp=int(time.time()), sender="1")
            await store.sync_messages("one", [row])
            row["sender"] = "Sam"
            assert await store.sync_messages("one", [row]) == [row]
            assert await store.sync_messages("one", []) == [row]
            expired = datetime.now(UTC) - timedelta(hours=25)
            async with store.engine.begin() as conn:
                await conn.execute(update(messages).values(sent_at=expired))
                await conn.execute(update(briefs).values(created_at=expired))
                await conn.execute(update(conversations).values(updated_at=expired))
            assert not await store.sync_messages("one", [])
            assert not await store.recent_briefs("one", "c")
            assert await store.conversation("20") is None
            await store.prune()
            async with store.engine.connect() as conn:
                for table in (messages, briefs, conversations):
                    assert await conn.scalar(select(func.count()).select_from(table)) == 0
        finally:
            await store.engine.dispose()

    asyncio.run(check())
