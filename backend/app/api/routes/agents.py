import asyncio
from datetime import datetime
from secrets import token_urlsafe
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app import store
from app.agents.live import ask_model, brief_source, india, live_graph
from app.agents.llm import BRIEF_PROMPT, SYSTEM_PROMPT, LLMConfigError
from app.api.routes.whatsapp import command, local_only, read_export
from app.schemas.whatsapp import DateOrder, ParsedChat

router = APIRouter(prefix="/agents", tags=["agents"])


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=100)
    question: str = Field(max_length=2000, pattern=r"\S")


def recent_records(chat: ParsedChat) -> list[str]:
    # Keep complete messages, newest first, until the model input budget is full.
    remaining = 60_000
    records = []
    for message in reversed(chat.messages):
        record = message.model_dump_json()
        remaining -= len(record.encode("utf-8")) + 1
        if remaining < 0:
            break
        records.append(record)
    if not records:
        raise HTTPException(413, "The last message is too large to analyze.")
    records.reverse()
    return records


@router.post("/summary")
async def summarize(file: UploadFile, response: Response, date_order: DateOrder = "dmy"):
    """Send recent messages from one .txt export to the configured AI provider."""
    response.headers["Cache-Control"] = "no-store"
    chat = await run_in_threadpool(read_export, file, date_order)
    records = recent_records(chat)
    source = "WhatsApp records (JSON lines):\n" + "\n".join(records)
    messages = [("system", SYSTEM_PROMPT), ("human", source + "\n\n" + BRIEF_PROMPT)]
    summary = await ask_model(messages)

    session_id = token_urlsafe(32)
    await store.save_conversation(session_id, messages + [("ai", summary)])

    return {
        "session_id": session_id,
        "summary": summary,
        "messages_used": len(records),
        "total_messages": chat.message_count,
    }


@router.post("/chat")
async def chat(request: ChatRequest, response: Response) -> dict[str, str]:
    """Ask about the records used for a summary. Keep the session ID private."""
    response.headers["Cache-Control"] = "no-store"
    previous = await store.conversation(request.session_id)
    if previous is None:
        raise HTTPException(404, "Session unavailable. Upload the export again.")

    history = [(role, text) for role, text in previous.history]
    question = ("human", request.question.strip())
    reply = await ask_model(history + [question])
    if not await store.append_turn(request.session_id, previous, question, reply):
        raise HTTPException(409, "Conversation changed or expired. Retry your question.")
    return {"reply": reply}


@router.post("/ping")
async def ping() -> dict[str, str]:
    return {"reply": await ask_model([("human", "Reply with only the word pong.")])}


# One linked WhatsApp account per local server.
live = APIRouter(prefix="/live", dependencies=[Depends(local_only)])
brief_lock = asyncio.Lock()
sync_lock = asyncio.Lock()
DB_ERROR = "Database unavailable. Retrying shortly."
schedule_error = None


async def synced_inbox():
    async with sync_lock:
        data = await command("inbox")
        account = data.pop("account", None)
        if data.get("status") == "ready":
            if not account or not data.get("connection"):
                raise HTTPException(503, "Reconnect the WhatsApp service.")
            data["messages"] = await store.sync_messages(account, data["messages"])
        return data, account


@live.get("/inbox")
async def inbox():
    data, account = await synced_inbox()
    if account:
        briefs = await store.recent_briefs(account, data["connection"])
        if briefs:
            data["brief"], data["past"] = briefs[0], briefs[1:]
    data["generating"] = brief_lock.locked()
    data["schedule_error"] = schedule_error
    return data


class BriefItem(BaseModel):
    kind: Literal["Urgent", "Reply needed", "Decision", "FYI"]
    title: str
    detail: str
    refs: list[int] = Field(min_length=1)


class Dashboard(BaseModel):
    items: list[BriefItem] = Field(min_length=1)


def dashboard_items(answer: str, rows: list[dict]) -> list[dict]:
    # Map the model's numbered references back to actual WhatsApp messages.
    raw = answer.removeprefix("```json").removeprefix("```").removesuffix("```").strip()
    try:
        dashboard = Dashboard.model_validate_json(raw)
    except ValidationError:
        return []
    cards = []
    for item in dashboard.items:
        sources = [rows[n - 1] for n in dict.fromkeys(item.refs) if 1 <= n <= len(rows)]
        if sources:
            cards.append({
                "kind": item.kind, "title": item.title, "detail": item.detail,
                "chat": sources[0]["chat"], "ids": [row["id"] for row in sources],
            })
    return cards


@live.post("/summary")
async def live_summary():
    global schedule_error
    if brief_lock.locked():
        raise HTTPException(409, "A brief is already being prepared.")
    async with brief_lock:
        data, account = await synced_inbox()
        if not data.get("activeSince"):
            raise HTTPException(409, "Activate the agent first.")
        rows = data["messages"]
        if not rows:
            raise HTTPException(409, "No new messages yet.")
        source = await brief_source(rows)
        prompt = """Create a concise morning briefing from the supplied records in IST.
Return only JSON, using this structure:
{"items":[{"kind":"Reply needed","title":"Short headline","detail":"What happened and who needs to act, with sender and time","refs":[1,2]}]}
Use only these kinds: Urgent (time-sensitive action), Reply needed (open request),
Decision (confirmed outcome), FYI (routine update). Include at most 8 items.
Use one chat per item. Cite real numeric ref values supporting the item.
Do not use urgent or reply needed for resolved matters. No markdown.
Records follow:
"""
        answer = await ask_model([("system", SYSTEM_PROMPT), ("human", prompt + source)])
        items = dashboard_items(answer, rows)
        if not items:
            raise HTTPException(502, "Could not verify brief sources. Please refresh the brief.")
        summary = "\n".join(item["title"] + " — " + item["detail"] for item in items)
        current = await command("status")
        if current.get("connection") != data["connection"]:
            raise HTTPException(409, "WhatsApp disconnected.")
        latest = {
            "connection": data["connection"], "summary": summary, "items": items,
            "count": len(rows), "created": datetime.now(india).isoformat(),
        }
        await store.save_brief(account, latest)
        schedule_error = None
        return latest


class Turn(BaseModel):
    question: str = Field(max_length=2000)
    reply: str = Field(max_length=16000)


class LiveQuestion(BaseModel):
    question: str = Field(max_length=2000, pattern=r"\S")
    connection: str
    chat_id: str | None = Field(default=None, min_length=1, max_length=256)
    # A button or voice tool can explicitly request a brief. Empty means this chat.
    brief_chat: str | None = Field(default=None, max_length=256)
    history: list[Turn] = Field(default_factory=list, max_length=5)


@live.post("/chat")
async def live_chat(request: LiveQuestion):
    data, _ = await synced_inbox()
    if data.get("connection") != request.connection:
        raise HTTPException(409, "WhatsApp connection changed. Refresh and try again.")
    if not data.get("messages"):
        raise HTTPException(409, "No captured messages yet.")
    try:
        result = await live_graph.ainvoke({
            "question": request.question.strip(),
            "rows": data["messages"],
            "selected": request.chat_id,
            "target": request.brief_chat,
            "history": [(turn.question, turn.reply) for turn in request.history],
        })
    except LLMConfigError as exc:
        raise HTTPException(503, str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(502, "Could not process the chat request. Please retry.") from exc
    if (await command("status")).get("connection") != request.connection:
        raise HTTPException(409, "WhatsApp disconnected.")
    return {"reply": result["reply"]}


async def morning_schedule():
    global schedule_error
    last_run = None
    while True:
        now = datetime.now(india)
        try:
            await store.prune()
            # Capture even with the dashboard closed.
            state, _ = await synced_inbox()
            if schedule_error == DB_ERROR or not state.get("activeSince"):
                schedule_error = None
            if state.get("activeSince") and now.hour == 8 and now.minute == 0 and last_run != now.date():
                last_run = now.date()
                if not brief_lock.locked() and state.get("messages"):
                    await live_summary()
        except HTTPException as exc:
            schedule_error = exc.detail
        except SQLAlchemyError:
            schedule_error = DB_ERROR
        await asyncio.sleep(20)


router.include_router(live)
