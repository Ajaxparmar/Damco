# Damco setup guide

This guide explains the complete process after cloning the repository. It assumes macOS or Linux, but the same commands work in a compatible shell on other systems.

## 1. Install the prerequisites

Install these tools before cloning the project:

- Git
- Python 3.11 or newer
- Node.js 22.12 or newer and npm
- Docker Desktop with Docker Compose
- Google Chrome for the WhatsApp Web browser session when running on macOS

You also need an OpenAI API key for voice and the default text model. Anthropic can be used for text generation by changing the model provider, but voice still uses OpenAI.

## 2. Clone the repository

Open a terminal and run:

```sh
git clone https://github.com/Ajaxparmar/Damco.git
cd Damco
```

The remaining commands must be run from the `Damco` directory.

## 3. Install the project dependencies

Install the two JavaScript applications:

```sh
npm install --prefix frontend
npm install --prefix whatsapp-service
```

Create the Python virtual environment and install the backend packages:

```sh
python3 -m venv backend/venv
backend/venv/bin/python -m pip install -r backend/requirements.txt
```

The virtual environment keeps FastAPI, LangGraph, SQLAlchemy, and other backend packages isolated from your system Python.

## 4. Create the local configuration

Copy the example configuration without overwriting an existing file:

```sh
cp -n backend/.env.example backend/.env
```

Open `backend/.env` and add your key:

```env
OPENAI_API_KEY=your_openai_key_here
```

The default text provider is OpenAI. For Anthropic text generation, set the following values instead:

```env
MODEL_PROVIDER=anthropic
MODEL_NAME=your_anthropic_model
ANTHROPIC_API_KEY=your_anthropic_key_here
OPENAI_API_KEY=your_openai_key_here
```

Keep `backend/.env` private. Do not commit API keys to Git.

## 5. Start PostgreSQL with Docker

Start the database from the repository root:

```sh
sh backend/local-db.sh
```

This command creates `backend/.env.db` with a random local password if the file does not exist. It starts only the PostgreSQL service from `compose.yaml` and waits for its health check. The database is available at `127.0.0.1:55432`.

Apply the database schema:

```sh
backend/venv/bin/alembic -c backend/alembic.ini upgrade head
```

The migration creates the tables for recent messages, daily briefs, and AI conversation history.

To stop PostgreSQL later:

```sh
docker compose down
```

The database volume is retained by default. `docker compose down -v` removes the volume and deletes the local database records.

## 6. Start the backend

Open a new terminal, return to the repository directory, and run:

```sh
source backend/venv/bin/activate
cd backend
python -m uvicorn app.main:app --reload --port 8001
```

Leave this terminal open. FastAPI starts the WhatsApp Node.js worker when the dashboard requests a connection.

Check that the backend is healthy:

```sh
curl http://localhost:8001/health
```

The expected response is:

```json
{"status":"ok","env":"dev"}
```

## 7. Start the dashboard

Open another terminal and run:

```sh
npm run dev --prefix frontend
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

## 8. Connect WhatsApp

1. Select **Connect WhatsApp** in the Damco welcome screen.
2. Open WhatsApp on your phone.
3. Go to **Settings → Linked devices → Link a device**.
4. Scan the QR code shown by Damco.
5. Wait for the status to show that WhatsApp is connected.
6. Enter your name by typing or selecting **Speak**.
7. Optionally dictate your first question.
8. Select **Open Damco**.

Damco captures new messages only after activation. It includes group messages, personal messages, and your own replies in the recent inbox. The first daily brief can be generated with **Refresh brief**, and the scheduled brief runs at 8:00 AM India time while the backend is running.

## 9. Use text and voice

The **Today's brief** page displays dated cards with links to the source messages. **Chats** provides search and a chat-specific brief action. The assistant can answer questions about captured records and summarize a selected chat.

Select **Talk to Milla** on the Voice page to start a voice session. Allow microphone access when the browser asks. Milla speaks first, then listens for your question. Voice uses OpenAI Realtime and can incur API charges.

## 10. Troubleshooting

If the dashboard says the backend is offline, confirm that `sh backend/dev.sh --port 8001` is still running and check `http://localhost:8001/health`.

If the database is unavailable, confirm Docker Desktop is running and restart it with:

```sh
sh backend/local-db.sh
```

If WhatsApp pairing fails, close another Damco process or Chrome session using the same WhatsApp profile, then select **Connect WhatsApp** again. Only one FastAPI worker should use the local WhatsApp session.

If voice is unavailable, check that `OPENAI_API_KEY` is set, the browser has microphone permission, and the dashboard is opened at `http://localhost:3000`.

## 11. Stop the application

Stop the frontend and backend with `Ctrl+C` in their terminals. Stop PostgreSQL with:

```sh
docker compose down
```

The WhatsApp login session remains on the computer through the local WhatsApp browser profile. Unlink the device from WhatsApp when you no longer want this computer connected.
