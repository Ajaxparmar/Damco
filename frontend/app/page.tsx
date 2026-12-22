"use client";

import { useImperativeHandle, useEffect, useRef, useState } from "react";
import { readChat, saveChat, type Turn } from "./chat-session";
import Onboarding, { type Profile } from "./onboarding";
import { Voice } from "./voice";
import { inboxState, salutation, greeting } from "./agent-greeting";
import { useGreeting } from "./use-greeting";
import {
  AudioLines,
  CalendarDays,
  Menu,
  MessagesSquare,
  Mic,
  Send,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
const pages = ["Today's brief", "Chats", "Voice"];
const pageIcons = [CalendarDays, MessagesSquare, Mic];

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
type Transcript = (id: string, text: string, done: boolean) => void;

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
  page,
  initialQuestion,
  opening,
  selectedChat,
  briefAction,
  transcript,
  connection,
  available,
  open,
  close,
}: {
  page: string;
  initialQuestion: string;
  opening?: string;
  selectedChat?: string;
  briefAction: React.RefObject<(() => void) | null>;
  transcript: React.RefObject<Transcript | null>;
  connection?: string;
  available: boolean;
  open: boolean;
  close: () => void;
}) {
  // AgentChat remounts for each connection, after the inbox has loaded.
  const [saved] = useState(() => readChat(connection));
  const [history, setHistory] = useState<Turn[]>(saved?.history ?? []);
  const [question, setQuestion] = useState(saved?.draft ?? initialQuestion);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!connection || history.some((turn) => turn.typing)) return;
    saveChat(connection, {
      history,
      draft: question,
      page,
      chat: selectedChat,
      open,
    });
  }, [connection, history, question, page, selectedChat, open]);
  useImperativeHandle(
    transcript,
    () => (id, text, done) => {
      const created = Date.now();
      setHistory((previous) => {
        const index = previous.findIndex((turn) => turn.voiceId === id);
        if (index === -1)
          return text
            ? [
                ...previous,
                {
                  question: "",
                  reply: text,
                  voiceId: id,
                  typing: !done,
                  created,
                },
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
  useImperativeHandle(briefAction, () => () => {
    if (selectedChat) void ask(true);
  });
  async function ask(brief = false) {
    const text = brief ? "Brief this chat" : question.trim();
    if (!available || !text || pending) return;
    setError("");
    setPending(text);
    try {
      const { reply: response } = await request("/agents/live/chat", {
        connection,
        question: text,
        chat_id: selectedChat,
        brief_chat: brief ? "" : undefined,
        history:
          !history.length && opening
            ? [{ question: "Start the agent", reply: opening }]
            : history
                .filter((turn) => !turn.voiceId)
                .slice(-5)
                .map(({ question, reply }) => ({ question, reply })),
      });
      const reply = response.split("[SOURCES]")[0].trim();
      if (!reply) throw new Error("Please ask again.");
      const created = Date.now();
      setHistory((previous) => [
        ...previous,
        { question: text, reply, created },
      ]);
      if (!brief) setQuestion("");
    } catch (err) {
      setError((err as Error).message);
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
            {opening ??
              (available
                ? "Try “Summarize my chat with Priya” or ask about any captured message."
                : "Once messages arrive, ask about decisions, deadlines or replies.")}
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
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void ask();
        }}
      >
        <Input
          id="question"
          placeholder="Ask anything about your chats"
          aria-label="Question"
          maxLength={2000}
          value={pending && pending === question.trim() ? "" : question}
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
  const voice = useGreeting(setup === "welcome");
  const stopGreeting = voice.stop;
  const firstLoad = useRef(true);
  const [profile, setProfile] = useState<Profile>();
  const currentProfile =
    profile?.connection === inbox.connection ? profile : undefined;
  const [page, setPage] = useState("Voice");
  const [menu, setMenu] = useState(false);
  const transcript = useRef<Transcript | null>(null);
  const briefAction = useRef<(() => void) | null>(null);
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
            const session = readChat(data.connection);
            if (session && pages.includes(session.page)) {
              setPage(session.page);
              setOpen(session.open);
              if (
                session.page === "Chats" &&
                session.chat &&
                data.messages?.some(
                  (message: Message) => message.chatId === session.chat,
                )
              ) {
                setChat(session.chat);
              }
            }
            if (saved)
              setProfile({
                name: saved,
                prompt: "",
                connection: data.connection,
              });
            if (saved || session) {
              stopGreeting();
              setSetup("done");
            }
          } catch {
            // Storage can be disabled in private browsing.
          }
        }
        if (data.status === "ready") firstLoad.current = false;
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
  }, [busy, setup, stopGreeting]);
  const { brief, status, synced } = inbox;
  const ready = status === "ready";
  const active = !!inbox.activeSince;
  const review = inboxState(inbox);
  const hello = synced ? salutation(new Date(synced)) : "Hello";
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
  const sourceChats = new Set(
    messages.filter((m) => source?.ids.includes(m.id)).map((m) => m.chatId),
  );
  const selectedChat =
    page === "Chats"
      ? chat || (sourceChats.size === 1 ? [...sourceChats][0] : undefined)
      : undefined;
  const showThread = !!chat || !!source;
  const visible = (
    showThread
      ? thread
      : Array.from(chats.values()).filter((m) => matches.has(m.chatId))
  )
    .reverse()
    .sort((a, b) => b.timestamp - a.timestamp);
  const days = new Map<string, Brief[]>();
  const history = [...(brief ? [brief] : []), ...(inbox.past ?? [])];
  for (const entry of history.sort(
    (a, b) => Date.parse(b.created) - Date.parse(a.created),
  )) {
    const day = new Date(entry.created).toLocaleDateString("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
    const entries = days.get(day) ?? [];
    entries.push(entry);
    days.set(day, entries);
  }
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
      const result = await request(
        name === "summary" ? "/agents/live/summary" : "/whatsapp/" + name,
        {},
      );
      if (
        name === "activate" &&
        result.activeSince &&
        result.connection === inbox.connection
      ) {
        void voice.play("inbox", currentProfile?.name ?? "", review);
      }
      if (name === "pause") voice.stop();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }
  function points(entry: Brief) {
    if (!entry.items.length) return <p>{entry.summary || "No highlights."}</p>;
    return (
      <ul>
        {entry.items.map((item, index) => {
          const available = messages.some((m) => item.ids.includes(m.id));
          const priority = ["Urgent", "Reply needed"].includes(item.kind);
          return (
            <li key={index}>
              {priority && <strong className="priority">{item.kind} · </strong>}
              {available ? (
                <button
                  className="link"
                  onClick={() => navigate("Chats", item)}
                >
                  {item.chat}
                </button>
              ) : (
                <strong>{item.chat}</strong>
              )}
              {" — "}
              {item.title}
              {item.detail && item.detail !== item.title && (
                <>
                  {/[.!?]$/.test(item.title) ? " " : ". "}
                  {item.detail}
                </>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  if (setup !== "done") {
    return (
      <Onboarding
        voice={voice}
        hello={hello}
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
          if (!details) voice.stop();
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
              onStart={stopGreeting}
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
                    ? `${hello}, ${currentProfile.name}`
                    : hello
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
            </div>
            <h2>Daily briefs</h2>
            {Array.from(days, ([day, [latest, ...earlier]]) => (
              <article className="paper daily-brief" key={day}>
                <div className="brief-heading">
                  <h3>{day}</h3>
                  <time dateTime={latest.created}>
                    {time(Date.parse(latest.created))} IST
                  </time>
                </div>
                {points(latest)}
                {earlier.map((entry) => (
                  <details key={entry.created}>
                    <summary>
                      Earlier brief · {time(Date.parse(entry.created))} IST
                    </summary>
                    {points(entry)}
                  </details>
                ))}
              </article>
            ))}
            {!days.size && active && (
              <p className="paper">
                {working
                  ? "Preparing your brief…"
                  : messages.length
                    ? "Select Refresh brief to see the highlights."
                    : "Your first brief will appear here once messages arrive and a brief is generated."}
              </p>
            )}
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
                      : "Select Connect WhatsApp and scan the QR code to get started."}
                </p>
              </article>
            )}
            <div className="brief-footer">
              <small>Briefs are available for up to 24 hours.</small>
              {active && control}
              <Button variant="outline" onClick={() => setSetup("welcome")}>
                Replay welcome
              </Button>
            </div>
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
            {selectedChat && chats.has(selectedChat) && (
              <Button
                className="green mt-3"
                onClick={() => {
                  setOpen(true);
                  briefAction.current?.();
                }}
              >
                Brief this chat
              </Button>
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
      </main>
      <AgentChat
        page={page}
        opening={
          active && synced
            ? greeting(currentProfile?.name ?? "", review, new Date(synced))
            : undefined
        }
        briefAction={briefAction}
        selectedChat={selectedChat}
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
