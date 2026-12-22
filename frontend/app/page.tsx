"use client";

import {
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import Onboarding, { type Profile } from "./onboarding";
import { Voice } from "./voice";
import {
  AudioLines,
  CalendarDays,
  History,
  Menu,
  MessageCircle,
  MessagesSquare,
  Mic,
  Send,
  Settings,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
const pages = [
  "Today's brief",
  "Chats",
  "Ask the agent",
  "Past briefs",
  "Settings",
  "Voice",
];
const pageIcons = [
  CalendarDays,
  MessagesSquare,
  MessageCircle,
  History,
  Settings,
  Mic,
];

type Message = {
  id: string;
  chatId: string;
  group: boolean;
  chat: string;
  sender: string;
  timestamp: number;
  text: string;
};
type Item = {
  kind: string;
  title: string;
  detail: string;
  chat: string;
  ids: string[];
};
type Brief = { created: string; count: number; summary: string; items: Item[] };
type Inbox = {
  status: string;
  connection?: string;
  activeSince?: number;
  messages?: Message[];
  generating?: boolean;
  schedule_error?: string;
  brief?: Brief;
  past?: Brief[];
  synced?: number;
};
type Turn = {
  question: string;
  reply: string;
  voiceId?: string;
  typing?: boolean;
};
type Transcript = (id: string, text: string, done: boolean) => void;

// Keep the model's required citations separate from the conversational answer.
const chatFormat = `Answer directly in one short plain sentence by default. Combine repeated updates into the latest clear request. Skip introductions, reasoning, bullets, markdown and reference numbers. Include times, quotes, history or extra detail in the answer only when asked. Put all supporting citations below a separate line containing exactly [SOURCES].

Question: `;

function time(stamp: number, day = false) {
  return new Date(stamp).toLocaleString("en-US", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    ...(day ? { day: "numeric", month: "short" } : {}),
  });
}

async function request(path: string, body?: object) {
  const response = await fetch(
    api + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await response.json();
  if (!response.ok)
    throw new Error(
      typeof data.detail === "string"
        ? data.detail
        : "Request failed. Please try again.",
    );
  return data;
}

function AgentChat({
  initialQuestion,
  transcript,
  connection,
  available,
  open,
  close,
}: {
  initialQuestion: string;
  transcript: React.RefObject<Transcript | null>;
  connection?: string;
  available: boolean;
  open: boolean;
  close: () => void;
}) {
  const [history, setHistory] = useState<Turn[]>([]);
  const [question, setQuestion] = useState(initialQuestion);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useImperativeHandle(
    transcript,
    () => (id, text, done) => {
      setHistory((previous) => {
        const index = previous.findIndex((turn) => turn.voiceId === id);
        if (index === -1)
          return text
            ? [
                ...previous,
                { question: "", reply: text, voiceId: id, typing: !done },
              ]
            : previous;
        return previous.map((turn, i) =>
          i === index
            ? { ...turn, reply: text || turn.reply, typing: !done }
            : turn,
        );
      });
    },
    [],
  );
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [history, pending, open]);
  async function ask(event: FormEvent) {
    event.preventDefault();
    const text = question.trim();
    if (!available || !text || pending) return;
    setError("");
    setQuestion("");
    setPending(text);
    try {
      const { reply: response } = await request("/agents/live/chat", {
        connection,
        question: chatFormat + text,
        history: history.filter((turn) => !turn.voiceId).slice(-5),
      });
      const reply = response.split("[SOURCES]")[0].trim();
      if (!reply) throw new Error("Please ask again.");
      setHistory((previous) => [...previous, { question: text, reply }]);
    } catch (err) {
      setError((err as Error).message);
      setQuestion(text);
    } finally {
      setPending("");
    }
  }
  return (
    <aside className={"agent " + (open ? "open" : "")} aria-label="Agent chat">
      <h2>
        Ask about your day
        <button className="close" onClick={close} aria-label="Close chat">
          <X size={18} />
        </button>
      </h2>

      <div className="conversation" aria-live="polite">
        {!history.length && !pending && (
          <p className="hint">
            {available
              ? "Ask about any captured message, even before refreshing your brief."
              : "Once messages arrive, ask about decisions, deadlines or replies."}
          </p>
        )}
        {history.map((turn, i) => (
          <div key={i}>
            {turn.question && <p className="bubble mine">{turn.question}</p>}
            <p className={turn.typing ? "bubble typing" : "bubble"}>
              {turn.reply}
            </p>
          </div>
        ))}
        {pending && (
          <>
            <p className="bubble mine">{pending}</p>
            <p className="bubble">Reading your messages…</p>
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <div ref={end} />
      </div>
      <div className="suggestions">
        {["Who needs a reply?", "Open deadlines this week"].map((q) => (
          <button
            key={q}
            disabled={!available || !!pending}
            onClick={() => {
              setQuestion(q);
              document.getElementById("question")?.focus();
            }}
          >
            {q}
          </button>
        ))}
      </div>
      <form onSubmit={ask}>
        <Input
          id="question"
          placeholder="Ask anything about your chats"
          aria-label="Question"
          maxLength={2000 - chatFormat.length}
          value={question}
          disabled={!!pending}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button
          className="green"
          aria-label="Send question"
          disabled={!available || !question.trim() || !!pending}
        >
          <Send size={18} />
        </Button>
      </form>
    </aside>
  );
}

export default function Home() {
  const [inbox, setInbox] = useState<Inbox>({ status: "loading" });
  const [setup, setSetup] = useState<"welcome" | "pair" | "done">("welcome");
  const firstLoad = useRef(true);
  const [profile, setProfile] = useState<Profile>();
  const currentProfile =
    profile?.connection === inbox.connection ? profile : undefined;
  const [page, setPage] = useState("Voice");
  const [menu, setMenu] = useState(false);
  const transcript = useRef<Transcript | null>(null);
  const voicePage = page === "Voice";
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<Item>();
  const [chat, setChat] = useState("");
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const data = await request("/agents/live/inbox");
        if (stopped) return;
        if (firstLoad.current && data.status === "ready" && data.connection) {
          try {
            const saved = sessionStorage.getItem(
              "damco-name:" + data.connection,
            );
            if (saved) {
              setProfile({
                name: saved,
                prompt: "",
                connection: data.connection,
              });
              setSetup("done");
            }
          } catch {
            // Storage can be disabled in private browsing.
          }
        }
        firstLoad.current = false;
        setInbox({ ...data, synced: Date.now() });
      } catch {
        if (!stopped) setInbox({ status: "offline" });
      }
      if (!stopped) timer = setTimeout(refresh, setup === "done" ? 3000 : 1500);
    }
    refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [busy, setup]);
  const { brief, status, synced } = inbox;
  const ready = status === "ready";
  const active = !!inbox.activeSince;
  const messages = inbox.messages || [];
  // A contact and a group can share a display name. Group by WhatsApp ID.
  const chats = new Map<string, Message>();
  const matches = new Set<string>();
  const thread: Message[] = [];
  const search = query.trim().toLowerCase();
  for (const message of messages) {
    const id = message.chatId;
    const previous = chats.get(id);
    if (!previous || message.timestamp >= previous.timestamp) {
      // Reinsert to preserve arrival order when timestamps tie.
      chats.delete(id);
      chats.set(id, message);
    }
    const text = [message.chat, message.sender, message.text].join(" ");
    if (search && !text.toLowerCase().includes(search)) continue;
    matches.add(id);
    if (chat && chat !== id) continue;
    if (source && !source.ids.includes(message.id)) continue;
    thread.push(message);
  }
  const showThread = !!chat || !!source;
  const visible = (
    showThread
      ? thread
      : Array.from(chats.values()).filter((m) => matches.has(m.chatId))
  )
    .reverse()
    .sort((a, b) => b.timestamp - a.timestamp);
  const items = brief?.items || [];
  const attention = items.filter(
    (i) => i.kind === "Urgent" || i.kind === "Reply needed",
  );

  const working = busy === "summary" || inbox.generating;
  const date = synced
    ? new Date(synced).toLocaleDateString("en-GB", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "Asia/Kolkata",
      })
    : "";
  function navigate(name: string, item?: Item) {
    setMenu(false);
    if (name === "Ask the agent") {
      setOpen(!voicePage);
      document.getElementById("question")?.focus();
      return;
    }
    setPage(name);
    setOpen(false);
    setQuery("");
    setChat("");
    setSource(item);
    document.querySelector("main")?.scrollTo(0, 0);
  }
  async function action(name: string) {
    setError("");
    setBusy(name);
    try {
      await request(
        name === "summary" ? "/agents/live/summary" : "/whatsapp/" + name,
        {},
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  function cards(list: Item[]) {
    return list.map((item, index) => {
      const count = messages.filter((m) => item.ids.includes(m.id)).length;
      return (
        <article className="paper" key={index}>
          <div className="tags">
            {["Urgent", "Reply needed"].includes(item.kind) && (
              <span className={item.kind === "Urgent" ? "urgent" : "reply"}>
                {item.kind}
              </span>
            )}
            <span>{item.chat}</span>
          </div>
          <h3>{item.title}</h3>
          {item.detail && <p>{item.detail}</p>}
          {count ? (
            <button className="link" onClick={() => navigate("Chats", item)}>
              View {count} {count === 1 ? "message" : "messages"}
            </button>
          ) : (
            <small>Messages expired</small>
          )}
        </article>
      );
    });
  }
  if (setup !== "done") {
    return (
      <Onboarding
        api={api}
        status={status}
        connection={inbox.connection}
        active={active}
        startPairing={setup === "pair"}
        finish={(details) => {
          if (details) {
            try {
              sessionStorage.setItem(
                "damco-name:" + details.connection,
                details.name,
              );
            } catch {
              // Keep the in-memory profile when storage is unavailable.
            }
            setProfile(details);
            setPage("Voice");
          }
          setMenu(false);
          setOpen(false);
          setSetup("done");
        }}
      />
    );
  }
  const control = ready ? (
    <Button
      className="green"
      disabled={!!busy}
      onClick={() => action(active ? "pause" : "activate")}
    >
      {active ? "Pause agent" : "Activate agent"}
    </Button>
  ) : (
    <Button className="green" onClick={() => setSetup("pair")}>
      Connect WhatsApp
    </Button>
  );
  return (
    <div className={voicePage ? "dashboard voice-page" : "dashboard"}>
      {voicePage && (
        <button
          className="nav-toggle"
          aria-label="Toggle navigation"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          {menu ? <X size={20} /> : <Menu size={20} />}
        </button>
      )}
      {voicePage && menu && (
        <button
          aria-label="Dismiss navigation"
          className="nav-shade"
          onClick={() => setMenu(false)}
        />
      )}
      <aside className={menu ? "sidebar expanded" : "sidebar"}>
        <strong>
          <AudioLines />
          Damco
        </strong>
        <nav>
          {pages.map((name, index) => {
            const Icon = pageIcons[index];
            return (
              <button
                key={name}
                className={page === name ? "selected" : ""}
                onClick={() => navigate(name)}
              >
                <Icon size={18} />
                {name}
                {name === "Chats" && <span>{chats.size}</span>}
              </button>
            );
          })}
        </nav>
        <footer>
          {synced && ready ? (
            <div>Last synced {time(synced)}</div>
          ) : (
            <div>WhatsApp · {status}</div>
          )}
          <div>
            {active
              ? "Daily brief at 8:00 AM IST"
              : ready
                ? "Agent paused"
                : "Agent inactive"}
          </div>
        </footer>
      </aside>
      <main className={page === pages[0] ? "workspace overview" : "workspace"}>
        {voicePage ? (
          <>
            <div className="voice-brand">
              <AudioLines size={20} /> Damco
            </div>
            {active && (
              <span className="voice-linked">
                <span /> WhatsApp active
              </span>
            )}
            <Voice
              name={currentProfile?.name}
              key={inbox.connection || "offline"}
              inbox={inbox}
              onTranscript={(id, text, done) =>
                transcript.current?.(id, text, done)
              }
            />
            {!active && status !== "loading" && (
              <div className="voice-setup">
                {status === "offline" ? "Start FastAPI on port 8001." : control}
              </div>
            )}
            {error && <p role="alert">{error}</p>}
          </>
        ) : (
          <header>
            <div>
              <h1>
                {page === pages[0]
                  ? currentProfile
                    ? `Hello, ${currentProfile.name}`
                    : "Good morning"
                  : page}
              </h1>
              <p>
                {date}
                {page === pages[0] && messages.length > 0
                  ? " · since " + time(messages[0].timestamp * 1000, true)
                  : ""}
              </p>
            </div>
            {page === pages[0] &&
              (active ? (
                <Button
                  className="green"
                  disabled={!!busy || working || !messages.length}
                  onClick={() => action("summary")}
                >
                  {working ? "Refreshing…" : "Refresh brief"}
                </Button>
              ) : (
                control
              ))}
          </header>
        )}
        {!voicePage && (error || inbox.schedule_error) && (
          <p role="alert">{error || inbox.schedule_error}</p>
        )}
        {page === pages[0] && (
          <>
            <div className="stats">
              <button className="paper" onClick={() => navigate("Chats")}>
                <b>{chats.size}</b>chats with activity
              </button>
              <button className="paper" onClick={() => navigate("Chats")}>
                <b>{messages.length}</b>new messages
              </button>
              <button
                className="paper"
                onClick={() => navigate("Past briefs")}
                disabled={!brief}
              >
                <b>{brief ? attention.length : "—"}</b>need to know
              </button>
            </div>
            {!active && (
              <article className="paper notice">
                <h3>
                  {ready
                    ? "Agent paused"
                    : status === "offline"
                      ? "Backend offline"
                      : "Connect your WhatsApp"}
                </h3>
                <p>
                  {ready
                    ? "Activate to capture new personal and group messages, including your replies. Briefs and questions send captured content to your configured AI provider."
                    : status === "offline"
                      ? "Start the FastAPI server on port 8001."
                      : "Scan the QR code in the pairing tab, then return here to activate the agent."}
                </p>
              </article>
            )}
            {brief && (
              <>
                <h2>Needs you now</h2>
                {attention.length ? (
                  cards(attention)
                ) : (
                  <p>No open requests in this brief.</p>
                )}
              </>
            )}
          </>
        )}
        {page === "Chats" && (
          <>
            <h2>
              {showThread ? "WhatsApp messages" : "WhatsApp chats"} ·{" "}
              {visible.length}
            </h2>
            {chat && !source && (
              <div className="source">
                <button
                  className="link"
                  onClick={() => {
                    setChat("");
                    setQuery("");
                  }}
                >
                  ← All chats
                </button>
              </div>
            )}
            {source && (
              <div className="source">
                {source.chat} · {source.title}{" "}
                <button className="link" onClick={() => navigate("Chats")}>
                  Show all chats
                </button>
              </div>
            )}
            <div className="filters">
              <Input
                type="search"
                aria-label="Search messages"
                placeholder="Search messages or senders"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                aria-label="Filter by chat"
                value={chat}
                onChange={(e) => setChat(e.target.value)}
              >
                <option value="">All chats</option>
                {Array.from(chats, ([id, message]) => (
                  <option key={id} value={id}>
                    {message.chat}
                  </option>
                ))}
              </select>
            </div>
            <div className="paper feed">
              {!visible.length && (
                <p className="hint">
                  {messages.length
                    ? "No matching messages."
                    : active
                      ? "Waiting for new WhatsApp messages…"
                      : "Activate the agent to see new messages here."}
                </p>
              )}
              {visible.map((m) =>
                showThread ? (
                  <article key={m.id}>
                    <time>{time(m.timestamp * 1000, true)}</time>
                    <p>
                      {(m.group || m.sender === "You") && <b>{m.sender} · </b>}
                      {m.text}
                    </p>
                  </article>
                ) : (
                  <button
                    className="chat-preview"
                    key={m.chatId}
                    onClick={() => {
                      navigate("Chats");
                      setChat(m.chatId);
                    }}
                  >
                    <time>{time(m.timestamp * 1000, true)}</time>
                    <strong className="block truncate">{m.chat}</strong>
                    <span className="block truncate text-zinc-600">
                      {m.text}
                    </span>
                  </button>
                ),
              )}
            </div>
          </>
        )}
        {page === "Past briefs" && (
          <>
            {brief && (
              <>
                <h2>Latest brief · {time(Date.parse(brief.created), true)}</h2>
                {cards([
                  ...attention,
                  ...items.filter((item) => !attention.includes(item)),
                ])}
              </>
            )}
            {!brief && !inbox.past?.length && (
              <p className="paper notice">
                Earlier briefs from this connection appear here for up to 24
                hours.
              </p>
            )}
            {inbox.past?.map((b) => (
              <details className="paper notice" key={b.created}>
                <summary>
                  {time(Date.parse(b.created), true)} · {b.count} messages
                </summary>
                {cards(b.items)}
              </details>
            ))}
          </>
        )}
        {page === "Settings" && (
          <article className="paper notice">
            <h3>WhatsApp · {status}</h3>
            <p>
              While active, the agent captures new group and personal messages,
              including your replies. Briefs and chat questions send content to
              your configured AI provider.
            </p>
            <p>
              Messages and briefs stay available for up to 24 hours in
              PostgreSQL. Reconnect the same account to see them after a
              restart. Keep the backend running for the 8:00 AM IST brief.
            </p>
            <div className="flex gap-2 flex-wrap">
              {control}
              <Button variant="outline" onClick={() => setSetup("welcome")}>
                Replay welcome
              </Button>
            </div>
          </article>
        )}
      </main>
      <AgentChat
        initialQuestion={currentProfile?.prompt ?? ""}
        transcript={transcript}
        key={inbox.connection || "offline"}
        connection={inbox.connection}
        available={ready && !!messages.length}
        open={open}
        close={() => setOpen(false)}
      />
    </div>
  );
}
