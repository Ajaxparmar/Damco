import asyncio
import json
from base64 import b64decode
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request, Response, UploadFile
from fastapi.responses import HTMLResponse

from app.schemas.whatsapp import DateOrder, ParsedChat
from app.services.whatsapp import ExportError, parse_export

router = APIRouter(prefix="/whatsapp", tags=["whatsapp"])
MAX_BYTES = 5 * 1024 * 1024


@router.post("/parse")
def parse_chat(file: UploadFile, response: Response, date_order: DateOrder = "dmy") -> ParsedChat:
    """Parse a UTF-8 WhatsApp .txt export without saving it or calling a model.

    Choose dmy for day/month/year or mdy for month/day/year.
    Timestamps use the local time shown in the export. Entries without a
    sender are included in the count and have a null sender.
    """
    response.headers["Cache-Control"] = "no-store"
    return read_export(file, date_order)


def read_export(file: UploadFile, date_order: DateOrder) -> ParsedChat:
    if not (file.filename or "").lower().endswith(".txt"):
        raise HTTPException(415, "Upload the extracted .txt file without media.")
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "Export exceeds 5 MiB.")
    try:
        return parse_export(data.decode("utf-8-sig"), date_order)
    except UnicodeDecodeError as exc:
        raise HTTPException(422, "Expected a UTF-8 text export.") from exc
    except ExportError as exc:
        raise HTTPException(422, str(exc)) from exc


# A single local WhatsApp account, shared by requests to this FastAPI worker.
SERVICE = Path(__file__).resolve().parents[4] / "whatsapp-service"
process = None
lock = asyncio.Lock()


async def command(action: str) -> dict:
    global process
    # Send one command at a time so each caller gets its own JSON response.
    async with lock:
        try:
            if process is None or process.returncode is not None:
                if action != "connect":
                    return {"status": "disconnected"}
                process = await asyncio.create_subprocess_exec(
                    "node", "index.js", cwd=SERVICE,
                    stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    limit=8 * 1024 * 1024,
                )
            process.stdin.write((action + "\n").encode())
            line = await asyncio.wait_for(process.stdout.readline(), timeout=45)
            result = json.loads(line)
        except (OSError, ValueError, asyncio.CancelledError) as exc:
            if process and process.returncode is None:
                process.stdin.close()
            process = None
            if isinstance(exc, asyncio.CancelledError):
                raise
            raise HTTPException(503, "WhatsApp service unavailable. Check Node and npm ci.") from exc

    if "error" in result:
        raise HTTPException(502, result["error"])
    return result


def local_only(request: Request, response: Response):
    host = request.url.hostname
    origin = request.headers.get("origin")
    if (not request.client or request.client.host not in {"127.0.0.1", "::1"}
            or host not in {"localhost", "127.0.0.1", "::1"}
            or (origin and origin not in {str(request.base_url).rstrip("/"), "http://localhost:3000"})
            or request.headers.get("sec-fetch-site") == "cross-site"):
        raise HTTPException(403, "Use the local FastAPI site for WhatsApp pairing.")
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Frame-Options"] = "DENY"


local = APIRouter(dependencies=[Depends(local_only)])


@local.post("/connect")
async def connect():
    return await command("connect")


@local.get("/status")
async def status():
    return await command("status")


@local.post("/activate")
async def activate():
    result = await command("activate")
    if not result.get("activeSince"):
        raise HTTPException(409, "Connect WhatsApp first.")
    return result


@local.post("/pause")
async def pause():
    return await command("pause")


@local.get("/chats")
async def chats():
    result = await command("chats")
    if result["status"] != "ready":
        raise HTTPException(409, "Connect WhatsApp and wait for synchronization.")
    return result["chats"]


@local.get("/qr", response_class=HTMLResponse)
async def pairing():
    return """<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Link WhatsApp</title>
<style>
body{font:17px system-ui;max-width:34rem;margin:8vh auto;padding:1rem;color:#163832}
button{background:#11614e;color:white;padding:.8rem 1rem;border:0;border-radius:8px;cursor:pointer}
img{display:block;max-width:100%}[hidden]{display:none}a{color:#11614e}
</style>
<h1>Link WhatsApp</h1>
<p>Use a test account. This unofficial integration carries a risk of account restrictions.
Your session stays on this computer until you unlink it from your phone.</p>
<button id="connect">Connect WhatsApp</button>
<p id="state" role="status"></p>
<img hidden alt="WhatsApp pairing QR code" id="code">
<a hidden id="chats" href="/whatsapp/chats">View chat list</a>
<script>
const button = document.querySelector('#connect');
const code = document.querySelector('#code');
const state = document.querySelector('#state');
const chats = document.querySelector('#chats');
const labels = {
  disconnected: 'Disconnected', starting: 'Opening WhatsApp Web…',
  scan: 'On your phone, open WhatsApp → Linked devices → Link a device. Scan below.',
  syncing: 'Linked. Syncing chats…', ready: 'WhatsApp connected.',
  error: 'Could not connect. Check the backend terminal and retry.'
};
let timer;
async function refresh(start = false) {
  clearTimeout(timer);
  button.disabled = true;
  try {
    const response = await fetch(start ? '/whatsapp/connect' : '/whatsapp/status',
                                 {method: start ? 'POST' : 'GET'});
    if (!response.ok) throw Error();
    const data = await response.json();
    state.textContent = labels[data.status];
    button.hidden = !['disconnected','error'].includes(data.status);
    chats.hidden = data.status !== 'ready';
    code.hidden = data.status !== 'scan';
    if (!code.hidden) code.src = '/whatsapp/qr/image?t=' + Date.now();
  } catch {
    state.textContent = 'Service unavailable. Check the backend terminal.';
    code.hidden = chats.hidden = true;
    button.hidden = false;
  }
  button.disabled = false;
  timer = setTimeout(refresh, 3000);
}
button.onclick = () => refresh(true);
refresh();
</script></html>"""


@local.get("/qr/image", include_in_schema=False)
async def qr_image():
    result = await command("qr")
    if not result.get("image"):
        raise HTTPException(409, "No QR code available.")
    data = result["image"].split(",", 1)[1]
    return Response(b64decode(data), media_type="image/png", headers={"Cache-Control": "no-store"})


router.include_router(local)
