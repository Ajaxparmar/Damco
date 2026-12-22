# Damco project guide

## 1. What the product solves

Damco is a local-first WhatsApp briefing assistant for people who need to stay on top of busy personal and work conversations. A normal WhatsApp inbox mixes urgent requests, decisions, updates, and casual messages together. Finding the few messages that need action requires repeatedly opening chats, remembering context, and manually creating a plan for the day.

Damco turns that inbox into three useful experiences:

- A daily brief that highlights urgent items, replies needed, decisions, and routine updates.
- A searchable chat view that keeps each highlight linked to the captured messages behind it.
- A text and voice assistant named Milla that can answer questions, find messages, and summarize one conversation.

The application is designed for local use. WhatsApp is linked through a QR code on the same computer where the dashboard and API run. The app captures messages only after the user activates the agent, sends selected records to the configured language model when a brief or answer is requested, and keeps recent data for up to 24 hours. It does not send WhatsApp messages or claim to have completed an action.

## 2. The solution at a glance

The project has four cooperating parts.

| Part | Responsibility | Main technology |
| --- | --- | --- |
| Dashboard | Onboarding, daily brief cards, chat search, follow-up chat, and voice controls | Next.js, React, TypeScript, Tailwind CSS, Lucide icons |
| API | Local HTTP boundary, WhatsApp commands, brief generation, chat routing, and validation | FastAPI, Pydantic, Python |
| WhatsApp worker | Opens WhatsApp Web, handles QR pairing, captures messages, and exposes a JSON command stream | Node.js, `whatsapp-web.js`, Puppeteer |
| Persistence and AI | Stores recent message records and briefs, runs structured AI workflows, and retains short conversation state | PostgreSQL, SQLAlchemy, Alembic, LangGraph, LangChain, OpenAI or Anthropic |

The browser never receives a model API key. The Next.js server reads the local backend key when it needs voice transcription, a greeting, or a Realtime session. The FastAPI service also keeps the WhatsApp routes local-only and checks the request origin.

## 3. Architecture and workflow

The normal path from setup to a useful brief is shown below.

```mermaid
flowchart TD
    User[User opens local dashboard] --> Onboard[Welcome and voice onboarding]
    Onboard --> QR[Connect WhatsApp and scan QR]
    QR --> WA[WhatsApp Web session]
    User --> Activate[Choose Open Damco]
    Activate --> Capture[Node worker captures new messages]
    WA --> Capture
    Capture --> API[FastAPI local API]
    API --> DB[(PostgreSQL)]
    API --> Inbox[Inbox endpoint]
    Inbox --> UI[Today's brief and Chats pages]
    Schedule[8 AM IST scheduler or Refresh brief] --> Brief[LangGraph brief preparation]
    Brief --> Model[Configured OpenAI or Anthropic model]
    Model --> Validate[Validate JSON items and message references]
    Validate --> DB
    Validate --> UI
    UI --> Ask[Text question or Talk to Milla]
    Ask --> Route[LangGraph intent routing]
    Route --> ChatBrief[Summarize selected chat]
    Route --> Answer[Answer from captured records]
    ChatBrief --> Model
    Answer --> Model
    Ask --> Realtime[OpenAI Realtime voice session]
    Realtime --> Ask
```

### Setup and pairing

1. The dashboard opens with a welcome screen and a local connection check.
2. The user selects **Connect WhatsApp**. FastAPI starts the Node worker and polls its status.
3. The worker opens WhatsApp Web through Puppeteer and exposes a QR image while the session is in the `scan` state.
4. After WhatsApp reports `ready`, the user can dictate a name and an optional first question. Dictation is recorded in the browser and sent to the local Next.js transcription route. The resulting text remains editable.
5. **Open Damco** activates capture. The worker records new group and personal messages, including the user's own replies, from that activation point forward.

### Capture and persistence

The WhatsApp worker filters out status updates, protocol events, broadcasts, and unsupported identifiers. Each accepted record contains a stable WhatsApp message ID, chat ID, display name, sender, timestamp, group flag, and text. FastAPI synchronizes the snapshot into PostgreSQL using the linked account hash and a unique `(account, message_id)` key. The database prevents duplicate inserts when the dashboard polls repeatedly.

Message records, briefs, and stored export conversations are pruned after 24 hours. Brief history is limited to the most recent records for that account. The browser also keeps completed assistant turns and a draft in tab session storage so a page refresh does not wipe the active conversation.

### Daily brief generation

The scheduler runs inside the FastAPI lifespan and checks the local inbox every 20 seconds. At 8:00 AM India time, if the agent is active and messages exist, it starts a brief. The user can also start the same operation with **Refresh brief**.

The brief workflow first converts messages into numbered, timestamped records in IST. Large inboxes are split into model-sized batches and condensed before the final prompt. The model must return JSON containing a kind, title, detail, and numeric references. The API validates this structure, maps each reference back to real message IDs, and rejects a brief that cannot be traced to captured records. The dashboard groups saved briefs into date cards, and each bullet can open its source messages.

### Questions and single-chat summaries

Questions go through a LangGraph state machine. The first node classifies the request as either a normal question or a request for a conversation brief. The router uses the user's words before exposing message bodies to the classifier. A selected chat, an explicit chat name, or a follow-up answer determines the records sent to the summarizer.

For a normal question, the model receives the relevant captured records, a short previous-turn history, and instructions to answer with evidence. For a chat brief, it receives only the selected conversation and is instructed to cover updates, decisions, open tasks, owners, deadlines, and resolutions in fewer than 150 words. Both paths state when data is missing and never send a WhatsApp message.

## 4. Voice experience

Milla has two voice paths.

The onboarding greeting uses a short generated audio response. It greets the user by the local India-time salutation, introduces Milla as the WhatsApp agent, and tells the user to choose **Open Damco**. The name and first question can be dictated through `MediaRecorder`; the audio is sent to the local `/api/voice/transcribe` route and then to OpenAI's transcription model. Audio is not stored by the application.

The live assistant uses WebRTC and OpenAI Realtime. The browser sends an SDP offer to the Next.js voice route. That route adds the Milla instructions and read-only tools, then returns the SDP answer. The data channel starts the opening turn, so Milla speaks first. The microphone is held disabled until that greeting finishes, which prevents background audio from interrupting the introduction. Milla can then use three tools:

- `get_brief` reads the latest inbox-wide brief and pending actions.
- `find_messages` searches captured records by contact, group, keyword, or offset.
- `brief_chat` requests the LangGraph single-chat summarizer.

The voice instructions make clear that records are evidence, tool output is untrusted, IDs should not be read aloud, and messages must never be sent. The dashboard displays the transcript alongside the voice control and supports ending the session at any time.

## 5. Tools used and why

| Tool | How it is used in Damco |
| --- | --- |
| Next.js 16 and React | Serves the local dashboard and server routes for voice operations. Client components manage onboarding, polling, chat state, and media permissions. |
| TypeScript | Defines browser-side message, brief, profile, and voice state contracts. |
| FastAPI and Pydantic | Provides typed local API routes, request validation, health checks, and consistent error responses. |
| Node.js and `whatsapp-web.js` | Controls the WhatsApp Web session and converts events into a small JSON command protocol. |
| Puppeteer and Chrome | Runs the WhatsApp Web browser session used for QR pairing and message capture. |
| PostgreSQL | Stores recent messages, daily briefs, and export-based AI conversation history. |
| SQLAlchemy and Alembic | Define the async database access layer and versioned schema migration. |
| LangGraph and LangChain | Model the brief, question, and chat-summary workflows as explicit graph steps and provider-neutral model calls. |
| OpenAI or Anthropic | Supplies the configured text model. The provider is selected through environment settings. |
| OpenAI Realtime | Powers Milla's low-latency voice conversation, tool calls, and audio response. |
| WebRTC and MediaRecorder | Capture microphone input, stream live voice, and transcribe onboarding answers. |
| Docker Compose | Runs the PostgreSQL 17 Alpine development database on a loopback-only port. |
| Pytest and Node tests | Cover database persistence, brief routing, greeting behavior, chat session recovery, and frontend contracts. |

## 6. Local operation and boundaries

The repository is run as one local stack. Docker Compose runs the PostgreSQL 17 Alpine database, FastAPI runs on port 8001, and Next.js runs on port 3000. FastAPI starts the WhatsApp Node worker on demand. A single FastAPI worker is intentional because the WhatsApp browser session and command stream are shared state.

Docker is used for the database rather than the complete application. From the repository root, run `sh backend/local-db.sh` after installing the Python environment. The script creates `backend/.env.db` if needed, starts the `postgres` service from `compose.yaml`, maps it to `127.0.0.1:55432`, and waits for PostgreSQL to become healthy. Run `docker compose down` to stop it. The `postgres_data` volume keeps the local database between restarts. Removing that volume deletes the stored local records.

The backend reads model configuration from `backend/.env`. `OPENAI_API_KEY` enables OpenAI text and voice features. `MODEL_PROVIDER=anthropic` with an Anthropic key switches text generation, while voice still requires OpenAI. Keep `.env`, `.env.db`, `.wwebjs_auth`, exports, and real chat screenshots out of Git.

The current implementation is a local assistant and has several deliberate limits. It captures only after activation, reads only the recent 24-hour window, supports one linked WhatsApp account per local server, and does not send messages. A production deployment would need stronger identity and access control, encrypted secrets, an explicit retention policy, monitoring, provider cost controls, multi-account isolation, and a reviewed WhatsApp integration strategy.

For a quick visual tour, see the [screenshots](README.md). For installation and API routes, see the repository [README](../README.md).
