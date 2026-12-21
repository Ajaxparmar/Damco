import re
from datetime import datetime

from app.schemas.whatsapp import DateOrder, Message, ParsedChat

# WhatsApp uses invisible direction marks around some names and dates.
MARKS = "\u200e\u200f\ufeff"
TIMESTAMP = re.compile(
    r"(?P<date>\d{1,2}[./-]\d{1,2}[./-](?:\d{4}|\d{2})),?\s+"
    r"(?P<time>\d{1,2}:\d{2}(?::\d{2})?)\s*(?P<period>am|pm)?",
    re.IGNORECASE,
)


class ExportError(ValueError):
    pass


def split_header(line: str) -> tuple[re.Match | None, str]:
    if line.startswith("["):  # iPhone
        stamp, separator, body = line[1:].partition("]")
        if not separator:
            return None, line
        body = body.lstrip()
    else:  # Android
        stamp, separator, body = line.partition(" - ")
        if not separator:
            return None, line
        stamp = stamp.rstrip()
    return TIMESTAMP.fullmatch(stamp), body.lstrip(MARKS)


def parse_timestamp(header: re.Match, order: DateOrder) -> datetime:
    first, second, year = re.split(r"[./-]", header["date"])
    day, month = (first, second) if order == "dmy" else (second, first)
    if len(year) == 2:
        year = "20" + year

    time = header["time"]
    time_format = "%H:%M" if not header["period"] else "%I:%M"
    if time.count(":") == 2:
        time_format += ":%S"
    if header["period"]:
        time += header["period"]
        time_format += "%p"

    clock = datetime.strptime(time, time_format)
    return clock.replace(year=int(year), month=int(month), day=int(day))


def parse_export(text: str, order: DateOrder) -> ParsedChat:
    messages: list[Message] = []
    lines: list[str] = []
    if "\x00" in text:
        raise ExportError("Expected a UTF-8 text export.")

    for number, raw in enumerate(text.splitlines(), 1):
        line = raw.lstrip(MARKS)
        header, body = split_header(line)
        # A line without a timestamp continues the previous message.
        if not header:
            if messages:
                lines.append(raw)
            elif line.strip():
                raise ExportError(f"Unrecognized WhatsApp header on line {number}.")
            continue

        if messages:
            messages[-1].text = "\n".join(lines)
        try:
            timestamp = parse_timestamp(header, order)
        except ValueError as exc:
            raise ExportError(f"Invalid timestamp on line {number}. Check date_order.") from exc

        name, separator, content = body.partition(": ")
        sender = name.strip().strip(MARKS) if separator else None
        lines = [content if sender else body]
        messages.append(Message(timestamp=timestamp, sender=sender or None, text=""))

    if not messages:
        raise ExportError("No messages found in this export.")
    messages[-1].text = "\n".join(lines)
    return ParsedChat(
        date_order=order,
        message_count=len(messages),
        participants=sorted({m.sender for m in messages if m.sender}),
        messages=messages,
    )
