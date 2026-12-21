from datetime import datetime
from typing import Literal

from pydantic import BaseModel

DateOrder = Literal["dmy", "mdy"]


class Message(BaseModel):
    timestamp: datetime
    sender: str | None
    text: str


class ParsedChat(BaseModel):
    date_order: DateOrder
    message_count: int
    participants: list[str]
    messages: list[Message]
