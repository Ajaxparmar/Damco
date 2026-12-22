# Morning Brief

Morning Brief turns incoming WhatsApp messages into a daily brief. Review urgent items, open the messages behind a summary, and ask follow-up questions by text or voice.

![Damco dashboard showing activity counts, daily briefs and the chat assistant](docs/dashboard.png)

[View the mobile and desktop screenshots](docs/README.md). The screenshots use sample conversations and a demo QR code.

[Read the project guide](docs/PROJECT_GUIDE.md) for the product solution, architecture, workflow diagram, voice flow, tools, roadmap, and limitations.

[Follow the setup guide](docs/SETUP_GUIDE.md) for the complete clone-to-first-run process.

The initial commits group the completed implementation by feature for review. Use the latest commit to run the full application.

## Architecture

```mermaid
flowchart LR
    UI[Next.js dashboard] --> API[FastAPI]
    API <-->|JSON over stdin and stdout| WA[Node.js WhatsApp service]
    WA <--> Web[WhatsApp Web]
    API --> Agent[LangGraph agent]
    Agent --> Model[OpenAI or Anthropic]
    UI --> Voice[Next.js voice route]
    Voice --> Realtime[OpenAI Realtime]
```

## Run locally

Use Python 3.11+, Node.js 22.12+, npm, and Docker Desktop with Docker Compose. The WhatsApp service uses Google Chrome on macOS when available and otherwise uses Puppeteer's default browser.

From the repository root, install the dependencies and create the local configuration.

```sh
npm install --prefix frontend
npm install --prefix whatsapp-service
python3 -m venv backend/venv
backend/venv/bin/python -m pip install -r backend/requirements.txt
cp -n backend/.env.example backend/.env
```

Start the PostgreSQL development database with Docker Compose.

```sh
sh backend/local-db.sh
```

This starts only PostgreSQL from `compose.yaml`. It creates `backend/.env.db` with a local database password the first time it runs, keeps PostgreSQL bound to `127.0.0.1:55432`, and waits for the database health check to pass. FastAPI, Next.js, and the WhatsApp worker still run with the local commands below. To stop the database, run `docker compose down` from the repository root. Add `-v` only when you intentionally want to remove the stored database volume.

Set `OPENAI_API_KEY` in `backend/.env` for the default text model. For Anthropic, set `MODEL_PROVIDER=anthropic`, choose a compatible `MODEL_NAME`, and set `ANTHROPIC_API_KEY`. Voice requires an OpenAI key even when text uses Anthropic. The frontend server can read that key from the backend file.

Start the API in one terminal.

```sh
source backend/venv/bin/activate
cd backend
python -m uvicorn app.main:app --reload --port 8001
```

Start the dashboard from the repository root in another terminal.

```sh
npm run dev --prefix frontend
```

Check [API health](http://localhost:8001/health), then open [Morning Brief](http://localhost:3000). Choose **Connect WhatsApp**, scan the QR code from WhatsApp's linked devices screen, enter your name, then choose **Open Damco** to activate message capture. FastAPI starts the Node.js service automatically. Use a single API worker for the shared account.

New messages arriving after activation populate the inbox. Leave the app running and connected for the scheduled brief at 8 AM India time. Voice requires microphone access and a browser with WebRTC support.

## API guide

See the [interactive API docs](http://localhost:8001/docs) for request formats.

| Route | Purpose |
| --- | --- |
| GET /health | Check the API without calling a model |
| POST /whatsapp/parse | Parse a UTF-8 text export up to 5 MiB locally |
| POST /agents/summary | Summarize an uploaded export |
| POST /agents/chat | Ask about an export |
| GET /whatsapp/qr | Pair a WhatsApp account |
| POST /whatsapp/activate or /whatsapp/pause | Start or pause message capture |
| GET /agents/live/inbox | Read the current inbox and brief |
| POST /agents/live/summary | Generate a brief on demand |
| POST /agents/live/chat | Ask about recent messages |

## Privacy

Run the services locally. AI features can send message content to the configured provider. Voice uses OpenAI. Only process conversations you have permission to share. Keep API keys, WhatsApp session data and personal chat exports out of Git.
