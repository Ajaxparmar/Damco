"""Short transactions for the single-worker Morning Brief service."""
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import create_async_engine

from app.db import briefs, conversations, database_url, messages


engine = create_async_engine(database_url(), pool_pre_ping=True, hide_parameters=True)
cutoff = func.now() - timedelta(days=1)


async def prune():
    async with engine.begin() as conn:
        for table, timestamp in (
            (messages, messages.c.sent_at),
            (briefs, briefs.c.created_at),
            (conversations, conversations.c.updated_at),
        ):
            await conn.execute(delete(table).where(timestamp <= cutoff))


async def save_conversation(session_id, history):
    async with engine.begin() as conn:
        await conn.execute(insert(conversations).values(session_id=session_id, history=history))
        overflow = select(conversations.c.session_id).order_by(
            conversations.c.updated_at.desc()
        ).offset(20)
        await conn.execute(delete(conversations).where(conversations.c.session_id.in_(overflow)))


async def conversation(session_id):
    async with engine.connect() as conn:
        return (await conn.execute(
            select(conversations.c.history, conversations.c.updated_at).where(
                conversations.c.session_id == session_id, conversations.c.updated_at > cutoff
            )
        )).first()


async def append_turn(session_id, previous, question, reply) -> bool:
    # Reject stale replies without holding a DB connection during an LLM request.
    history = previous.history + [question, ("ai", reply)]
    del history[3:-10]
    async with engine.begin() as conn:
        result = await conn.execute(
            update(conversations).where(
                conversations.c.session_id == session_id,
                conversations.c.updated_at == previous.updated_at,
                conversations.c.updated_at > cutoff,
            ).values(history=history, updated_at=func.now())
        )
        return result.rowcount == 1


async def sync_messages(account: str, rows: list[dict]) -> list[dict]:
    # WhatsApp returns a snapshot. Only write new messages or resolved names.
    async with engine.begin() as conn:
        saved = await conn.scalars(
            select(messages.c.payload).where(
                messages.c.account == account, messages.c.sent_at > cutoff
            ).order_by(messages.c.seq)
        )
        inbox = {row["id"]: row for row in saved}
        changes = []
        oldest = datetime.now(UTC) - timedelta(days=1)
        for row in rows:
            sent_at = datetime.fromtimestamp(row["timestamp"], UTC)
            if sent_at <= oldest or inbox.get(row["id"]) == row:
                continue
            inbox[row["id"]] = row
            changes.append(dict(account=account, message_id=row["id"], sent_at=sent_at, payload=row))
        if changes:
            stmt = insert(messages)
            await conn.execute(stmt.on_conflict_do_update(
                index_elements=[messages.c.account, messages.c.message_id],
                set_={"payload": stmt.excluded.payload},
            ), changes)
        return list(inbox.values())


async def save_brief(account: str, brief: dict):
    # The connection UUID belongs only to the current browser session.
    payload = {key: value for key, value in brief.items() if key != "connection"}
    async with engine.begin() as conn:
        await conn.execute(insert(briefs).values(
            account=account, payload=payload, created_at=datetime.fromisoformat(brief["created"])
        ))
        overflow = select(briefs.c.id).where(briefs.c.account == account).order_by(
            briefs.c.created_at.desc(), briefs.c.id.desc()
        ).offset(11)
        await conn.execute(delete(briefs).where(briefs.c.id.in_(overflow)))


async def recent_briefs(account: str, connection: str) -> list[dict]:
    async with engine.connect() as conn:
        rows = await conn.scalars(
            select(briefs.c.payload).where(
                briefs.c.account == account, briefs.c.created_at > cutoff
            ).order_by(briefs.c.created_at.desc(), briefs.c.id.desc()).limit(11)
        )
        return [dict(row, connection=connection) for row in rows]
