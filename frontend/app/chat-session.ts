export type Turn = {
  question: string;
  reply: string;
  voiceId?: string;
  typing?: boolean;
  created: number;
};

type ChatSession = {
  history: Turn[];
  draft: string;
  page: string;
  chat?: string;
  open: boolean;
};

const key = "damco-chat-v1";
const lifetime = 24 * 60 * 60 * 1000;

export function readChat(connection?: string): ChatSession | undefined {
  if (!connection) return;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    const cutoff = Date.now() - lifetime;
    if (saved?.connection !== connection || !(saved.savedAt > cutoff)) return;
    return {
      history: saved.history.filter(
        (turn: Turn) =>
          turn.created > cutoff &&
          typeof turn.question === "string" &&
          typeof turn.reply === "string" &&
          !turn.typing,
      ),
      draft: typeof saved.draft === "string" ? saved.draft : "",
      page: saved.page,
      chat: typeof saved.chat === "string" ? saved.chat : undefined,
      open: saved.open === true,
    };
  } catch {
    return;
  }
}

export function saveChat(connection: string, session: ChatSession) {
  const savedAt = Date.now();
  // Only keep completed turns. Never resume a recording or replay a request.
  const history = session.history.filter(
    (turn) => !turn.typing && turn.created > savedAt - lifetime,
  );
  try {
    sessionStorage.setItem(
      key,
      JSON.stringify({ ...session, connection, savedAt, history }),
    );
  } catch {
    // Storage may be blocked or full. Keep the conversation usable in memory.
  }
}
