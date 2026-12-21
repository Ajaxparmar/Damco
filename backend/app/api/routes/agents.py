import asyncio
import json
from collections import OrderedDict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from secrets import token_urlsafe

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ValidationError
from typing import Literal

from app.agents.llm import BRIEF_PROMPT, SYSTEM_PROMPT, LLMConfigError, chat_graph
from app.api.routes.whatsapp import command, local_only, read_export
from app.schemas.whatsapp import DateOrder, ParsedChat

router = APIRouter(prefix="/agents", tags=["agents"])

# Local demo only. Keep the 20 most recently used conversations in memory.
sessions: OrderedDict[str, list[tuple[str, str]]] = OrderedDict()


class ChatRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=100)
    question: str = Field(max_length=2000, pattern=r"\S")


async def ask_model(messages: list[tuple[str, str]]) -> str:
    try:
        result = await chat_graph.ainvoke({"messages": messages})
    except LLMConfigError as exc:
        raise HTTPException(503, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, "Model request failed.") from exc

    if not result["reply"]:
        raise HTTPException(502, "Model returned no text.")
    return result["reply"]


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
    sessions[session_id] = messages + [("ai", summary)]
    if len(sessions) > 20:
        sessions.popitem(last=False)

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
    history = sessions.get(request.session_id)
    if history is None:
        raise HTTPException(404, "Session unavailable. Upload the export again.")

    sessions.move_to_end(request.session_id)
    question = ("human", request.question.strip())
    reply = await ask_model(history + [question])
    history.extend([question, ("ai", reply)])
    # Preserve the source and summary, plus the last five question/answer pairs.
    del history[3:-10]
    return {"reply": reply}


@router.post("/ping")
async def ping() -> dict[str, str]:
    return {"reply": await ask_model([("human", "Reply with only the word pong.")])}


# One linked WhatsApp account per local server.
live = APIRouter(prefix="/live", dependencies=[Depends(local_only)])
india = ZoneInfo("Asia/Kolkata")
brief_lock = asyncio.Lock()
latest = {}
past_briefs = []
schedule_error = None


@live.get("/inbox")
async def inbox():
    data = await command("inbox")
    if latest and data.get("connection") == latest["connection"]:
        data["brief"] = latest
        data["past"] = [item for item in past_briefs if
                        datetime.now(india) - datetime.fromisoformat(item["created"]) < timedelta(days=1)]
    data["generating"] = brief_lock.locked()
    data["schedule_error"] = schedule_error
    return data


async def brief_source(rows: list[dict]) -> str:
    # Split large inboxes into batches so older chats also reach the model.
    batches = []
    batch = ""
    for number, row in enumerate(rows, 1):
        record = json.dumps({
            "ref": number,
            "time": datetime.fromtimestamp(row["timestamp"], india).isoformat(),
            "chat": row["chat"], "sender": row["sender"], "text": row["text"],
        }, ensure_ascii=False) + "\n"
        if len(record.encode()) > 60000:
            raise HTTPException(413, "One message exceeds the model input limit.")
        if batch and len(batch.encode()) + len(record.encode()) > 60000:
            batches.append(batch)
            batch = ""
        batch += record
    batches.append(batch)
    if len(batches) == 1:
        return batch
    notes = []
    for part in batches:
        notes.append(await ask_model([
            ("system", SYSTEM_PROMPT),
            ("human", "Keep the original numeric ref for each fact. Extract factual notes by chat, including names, times, tasks, decisions and resolutions.\n" + part),
        ]))
    return "Condensed notes from the captured chats:\n" + "\n".join(notes)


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
    global latest, schedule_error
    if brief_lock.locked():
        raise HTTPException(409, "A brief is already being prepared.")
    async with brief_lock:
        data = await command("inbox")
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
        if latest and latest["connection"] == data["connection"]:
            past_briefs.insert(0, latest)
            del past_briefs[10:]
        else:
            past_briefs.clear()
        latest = {
            "connection": data["connection"], "summary": summary, "items": items,
            "count": len(rows), "created": datetime.now(india).isoformat(),
        }
        schedule_error = None
        return latest


class Turn(BaseModel):
    question: str = Field(max_length=2000)
    reply: str = Field(max_length=16000)


class LiveQuestion(BaseModel):
    question: str = Field(max_length=2000, pattern=r"\S")
    connection: str
    history: list[Turn] = Field(default_factory=list, max_length=5)


@live.post("/chat")
async def live_chat(request: LiveQuestion):
    data = await command("inbox")
    if data.get("connection") != request.connection:
        raise HTTPException(409, "WhatsApp connection changed. Refresh and try again.")
    if not data.get("messages"):
        raise HTTPException(409, "No captured messages yet.")
    source = await brief_source(data["messages"])
    messages = [("system", SYSTEM_PROMPT + " Answer in plain text. Include the chat name when citing messages. Draft replies only; never claim to have sent anything.")]
    for turn in request.history:
        messages.extend([("human", turn.question), ("ai", turn.reply)])
    messages.append(("human", "Current WhatsApp records in IST:\n" + source +
                     "\nQuestion about these records: " + request.question.strip()))
    reply = await ask_model(messages)
    if (await command("status")).get("connection") != request.connection:
        raise HTTPException(409, "WhatsApp disconnected.")
    return {"reply": reply}


async def morning_schedule():
    global schedule_error, latest
    last_run = None
    while True:
        now = datetime.now(india)
        try:
            state = await command("status")
            if latest and (state.get("connection") != latest["connection"]
                           or now - datetime.fromisoformat(latest["created"]) >= timedelta(days=1)):
                latest = {}
                past_briefs.clear()
            if not state.get("activeSince"):
                schedule_error = None
            elif now.hour == 8 and now.minute == 0 and last_run != now.date():
                last_run = now.date()
                if not brief_lock.locked() and (await command("inbox")).get("messages"):
                    await live_summary()
        except HTTPException as exc:
            schedule_error = exc.detail
        await asyncio.sleep(20)


router.include_router(live)
