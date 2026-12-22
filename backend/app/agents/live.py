"""Route live WhatsApp questions before preparing any chat records for the model."""
import json
import re
from datetime import datetime
from typing import Literal, TypedDict
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from app.agents.llm import LLMConfigError, SYSTEM_PROMPT, chat_graph, get_llm

india = ZoneInfo("Asia/Kolkata")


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


class Intent(BaseModel):
    action: Literal["brief", "question"]
    chat: str = Field(description="Only the contact or group name in the request, or an empty string.")


class LiveState(TypedDict, total=False):
    question: str
    rows: list[dict]
    selected: str | None
    target: str | None
    history: list[tuple[str, str]]
    reply: str


async def classify(state: LiveState):
    if state.get("target") is not None:
        return {}
    history = state.get("history", [])
    question = state["question"].strip()
    if history and history[-1][1].startswith("Which chat should I summarize?"):
        if any(question.casefold() == row["chat"].casefold() for row in state["rows"]):
            return {"target": question}
    # Route on the user's words alone, before any message bodies or chat names are sent.
    router = get_llm().with_structured_output(Intent)
    intent = await router.ainvoke([
        ("system", """Classify the request in any language, including Hindi and Hinglish.
Use brief for a recap, catch-up or summary of one conversation, contact or group.
For 'brief this chat', 'summarize the chat' or 'iska summary do', leave chat empty.
For a named conversation copy only the literal name from the request.
Never expand, translate, or invent a name. Do not include the words chat or group.
Use question for ordinary questions, requests for a brief answer, or inbox-wide requests.
Do not answer the request."""),
        ("human", state["question"]),
    ])
    if intent.action == "question":
        return {"target": None}
    target = intent.chat.strip().casefold()
    # Model extractions can add words or truncate a longer group name.
    # Resolve literal names locally without giving the classifier the inbox.
    text = question.casefold()
    if not target:
        return {"target": ""}
    names = [
        name for name in {row["chat"].casefold() for row in state["rows"]}
        if name and (name in target or target in name)
        and re.search(r"(?<!\w)" + re.escape(name) + r"(?!\w)", text)
    ]
    longest = [name for name in names if not any(name != other and name in other for other in names)]
    if len(longest) == 1 and (target not in text or target in longest[0]):
        return {"target": longest[0]}
    if len(longest) > 1:
        return {"reply": "Which chat should I summarize? Please specify one conversation."}
    if target and target not in text:
        return {"reply": "Which chat should I summarize? Please use the name shown in Chats."}
    return {"target": target}


def select_chat(state: LiveState):
    names = {row["chatId"]: row["chat"] for row in state["rows"]}
    target = (state.get("target") or "").strip().casefold()
    if target:
        matches = [key for key, name in names.items() if name.casefold() == target]
        if not matches:
            matches = [key for key, name in names.items() if target in name.casefold()]
    elif state.get("selected"):
        matches = [state["selected"]] if state["selected"] in names else []
    else:
        matches = list(names)
    if not matches:
        return {"reply": "I couldn’t find captured messages for that chat. Check the name or open it in Chats."}
    if len(matches) > 1:
        choices = list(dict.fromkeys(names[key] for key in matches))
        if len(choices) != len(matches):
            return {"reply": "Several chats match that name. Open the conversation in Chats and tap Brief this chat."}
        return {"reply": "Which chat should I summarize? " + ", ".join(choices[:5]) +
                ". Ask me to summarize it by name, or open it in Chats."}
    rows = [row for row in state["rows"] if row["chatId"] == matches[0]]
    return {"rows": sorted(rows, key=lambda row: row["timestamp"])}


async def summarize_chat(state: LiveState):
    source = await brief_source(state["rows"])
    reply = await ask_model([
        ("system", SYSTEM_PROMPT + """
Summarize this one WhatsApp conversation in plain text, in the language of the request.
Start with the chat name and main takeaway. Cover key updates, confirmed decisions,
open tasks, owners, deadlines and replies needed only where supported. Mention resolved
items as resolved. Future commitments remain open until completion is confirmed.
Skip empty categories and avoid repeating facts. Stay under 150 words. Cite sender
and IST time inline, without numeric refs.
You only have captured messages from the past 24 hours, not the full chat history."""),
        ("human", "Request: " + state["question"] + "\nCaptured records in IST:\n" + source),
    ])
    return {"reply": reply}


async def answer_question(state: LiveState):
    source = await brief_source(state["rows"])
    messages = [("system", SYSTEM_PROMPT + """
Answer directly in one short plain sentence by default. Give more detail when requested.
Put supporting citations under a separate [SOURCES] line with chat names and times.
Draft replies only. Never claim to have sent anything.""")]
    for question, reply in state.get("history", []):
        messages.extend([("human", question), ("ai", reply)])
    messages.append(("human", "Current WhatsApp records in IST:\n" + source +
                     "\nQuestion about these records: " + state["question"]))
    return {"reply": await ask_model(messages)}


def route_intent(state: LiveState):
    if state.get("reply"):
        return END
    return "select_chat" if state.get("target") is not None else "answer_question"


builder = StateGraph(LiveState)
builder.add_node("classify", classify)
builder.add_node("select_chat", select_chat)
builder.add_node("summarize_chat", summarize_chat)
builder.add_node("answer_question", answer_question)
builder.add_edge(START, "classify")
builder.add_conditional_edges("classify", route_intent)
builder.add_conditional_edges("select_chat", lambda s: END if s.get("reply") else "summarize_chat")
builder.add_edge("summarize_chat", END)
builder.add_edge("answer_question", END)
live_graph = builder.compile()
