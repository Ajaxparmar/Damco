# Morning Brief

Use Node.js 22. Run `npm install` here and in `whatsapp-service`.
Start FastAPI with `./backend/dev.sh --port 8001` from the project root.
Run `npm run dev` here and open http://localhost:3000.

Connect WhatsApp, scan the QR code and return to activate the agent.
Keep the backend and WhatsApp connection running for the automatic 8 AM
India time brief. Messages are collected only while active. The inbox
uses memory and clears on disconnect or restart. Summaries and follow-up
questions send captured content to the configured model provider.

## Voice

With messages in the inbox, choose Start voice on the Voice screen. Allow microphone
access and speak. End voice releases the microphone. This is a browser session.
The server route uses OPENAI_API_KEY from the Next.js server environment or
the local backend/.env. Set OPENAI_REALTIME_MODEL to override gpt-realtime-2.1.
Use localhost for this single-user demo. Audio, requested messages and brief
results go to OpenAI and can incur charges.
