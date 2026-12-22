"""Exercise the actual live graph with synthetic chats and stubbed LLM calls."""
import asyncio
from unittest.mock import AsyncMock, Mock

import pytest
from fastapi import HTTPException

from app.agents import live
from app.api.routes import agents


def row(chat_id, name, text, timestamp=1):
    return dict(chatId=chat_id, chat=name, text=text, timestamp=timestamp, sender="Sam")


ROWS = [
    row("a", "Design", "Approved", 3),
    row("b", "Design Leads", "Private note"),
    row("a", "Design", "Proposed", 2),
]


def run(**changes):
    state = dict(question="Brief this chat", rows=ROWS, history=[], selected=None, target=None)
    return asyncio.run(live.live_graph.ainvoke({**state, **changes}))["reply"]


@pytest.fixture
def model(monkeypatch):
    answer = AsyncMock(return_value="Summary")
    monkeypatch.setattr(live, "ask_model", answer)
    monkeypatch.setattr(live, "get_llm", Mock(side_effect=AssertionError("Unexpected classifier")))
    return answer


def classify_as(monkeypatch, action, chat=""):
    router = Mock()
    router.ainvoke = AsyncMock(return_value=live.Intent(action=action, chat=chat))
    llm = Mock()
    llm.with_structured_output.return_value = router
    monkeypatch.setattr(live, "get_llm", lambda: llm)
    return router


def test_named_request_is_scoped_before_summarization(model, monkeypatch):
    router = classify_as(monkeypatch, "brief", "design")
    assert run(question="Summarize my Design chat", history=[("old", "unrelated")]) == "Summary"
    assert "Private note" not in str(router.ainvoke.await_args)
    prompt = model.await_args.args[0][-1][1]
    assert prompt.index("Proposed") < prompt.index("Approved")
    assert "Private note" not in prompt and "unrelated" not in prompt


def test_selected_thread_and_voice(model):
    assert run(target="", selected="b") == "Summary"
    assert "Approved" not in str(model.await_args)
    assert run(target="Leads") == "Summary"
    assert "Private note" in str(model.await_args)


def test_ambiguous_missing_and_expired_chats_do_not_fall_back_to_inbox(model):
    assert "Which chat" in run(target="")
    assert "Which chat" in run(target="Des")
    assert "couldn’t find" in run(target="", selected="expired")
    assert "couldn’t find" in run(target="No match")
    assert "Several chats" in run(target="Sam", rows=[row("a", "Sam", "x"), row("b", "Sam", "y")])
    model.assert_not_awaited()


def test_general_question_keeps_history(model, monkeypatch):
    classify_as(monkeypatch, "question")
    assert run(question="Who needs a reply?", history=[("before", "previous")]) == "Summary"
    assert ("ai", "previous") in model.await_args.args[0]


def test_reconnected_account_cannot_receive_old_reply(model, monkeypatch):
    monkeypatch.setattr(agents, "synced_inbox", AsyncMock(return_value=(
        {"connection": "first", "messages": ROWS}, "account"
    )))
    monkeypatch.setattr(agents, "command", AsyncMock(return_value={"connection": "second"}))
    request = agents.LiveQuestion(connection="first", question="Recap Design", brief_chat="Design")
    with pytest.raises(HTTPException) as exc:
        asyncio.run(agents.live_chat(request))
    assert exc.value.status_code == 409


@pytest.mark.parametrize(("extracted", "requested", "expected"), [
    ("Design Team", "Design", "Approved"),
    ("Design", "Design Leads", "Private note"),
])
def test_literal_names_override_inaccurate_extraction(model, monkeypatch, extracted, requested, expected):
    classify_as(monkeypatch, "brief", extracted)
    run(question=f"Give me a brief of the {requested} chat")
    assert expected in str(model.await_args)


def test_answer_to_clarification(model):
    reply = run(target="")
    assert run(question="Design", history=[("Brief the chat", reply)]) == "Summary"
    assert "Private note" not in str(model.await_args)
