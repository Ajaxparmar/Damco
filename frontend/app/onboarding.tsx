"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useDictation } from "./use-dictation";
import { Companion } from "./companion";
import type { InboxState } from "./agent-greeting";
import type { useGreeting } from "./use-greeting";
import {
  ArrowRight,
  AudioLines,
  Check,
  LoaderCircle,
  LockKeyhole,
  Mic,
  Square,
  Play,
  RefreshCw,
  ScanLine,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import styles from "./onboarding.module.css";

export type Profile = { name: string; prompt: string; connection: string };
type Step = "welcome" | "pair" | "success" | "profile" | "hello";
type Props = {
  voice: ReturnType<typeof useGreeting>;
  review: InboxState;
  hello: string;
  api: string;
  status: string;
  connection?: string;
  active: boolean;
  startPairing: boolean;
  finish: (profile?: Profile) => void;
};

function Pairing({ api, retry }: { api: string; retry: () => void }) {
  const [qr, setQr] = useState("");
  const [message, setMessage] = useState("Starting WhatsApp…");
  const [failure, setFailure] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    let url = "";
    async function poll(connect: boolean) {
      try {
        const path = connect ? "/whatsapp/connect" : "/whatsapp/status";
        const response = await fetch(api + path, {
          method: connect ? "POST" : "GET",
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(50000)]),
        });
        if (!response.ok) {
          setFailure(
            response.status === 403
              ? "Open Damco at http://localhost:3000 on this computer to link WhatsApp."
              : "The API is online but the WhatsApp service did not respond. Try again.",
          );
          return;
        }
        const { status, reason } = await response.json();
        if (signal.aborted) return;
        if (status === "error" || status === "disconnected") {
          setQr("");
          setFailure(
            reason === "profile_busy"
              ? "Another Damco session is using this WhatsApp profile. Close the other session and try again."
              : "WhatsApp Web couldn’t start. Check your internet connection and try again.",
          );
          return;
        }
        if (status === "scan") {
          const image = await fetch(api + "/whatsapp/qr/image", {
            cache: "no-store",
            signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
          });
          if (image.ok) {
            const blob = await image.blob();
            if (signal.aborted) return;
            if (url) URL.revokeObjectURL(url);
            url = URL.createObjectURL(blob);
            setQr(url);
          } else if (image.status !== 409) {
            setFailure("Couldn’t load the WhatsApp QR code. Try again.");
            return;
          } else {
            setQr("");
          }
        } else {
          setQr("");
          setMessage(
            status === "ready" || status === "syncing"
              ? "Syncing your account…"
              : "Preparing your QR code…",
          );
        }
        if (!signal.aborted) timer = setTimeout(() => poll(false), 2000);
      } catch {
        if (signal.aborted) return;
        setQr("");
        setFailure(
          "Can’t reach Damco’s local API. Check that it’s running on port 8001, then try again.",
        );
      }
    }
    const start = setTimeout(() => poll(true), 0);
    return () => {
      controller.abort();
      clearTimeout(start);
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [api]);

  return (
    <>
      <h2 id="setup-title">Connect WhatsApp</h2>
      {failure ? (
        <>
          <p role="alert">{failure}</p>
          <button className={styles.primary} onClick={retry}>
            <RefreshCw /> Try again
          </button>
        </>
      ) : (
        <>
          <p>
            On your phone, open WhatsApp, go to <strong>Linked devices</strong>{" "}
            and tap <strong>Link a device</strong>.
          </p>
          <div className={styles.qr}>
            {qr ? (
              <Image
                unoptimized
                src={qr}
                width={240}
                height={240}
                alt="Scan with WhatsApp to link this device"
              />
            ) : (
              <div role="status">
                <LoaderCircle className={styles.loader} />
                {message}
              </div>
            )}
          </div>
          <span className={styles.note}>
            <ScanLine />{" "}
            {qr ? "Scan the code to continue" : "Keep this window open"}
          </span>
          <p className={styles.fine}>
            Keep this code private. This unofficial integration can put your
            WhatsApp account at risk. Use a test account.
          </p>
        </>
      )}
    </>
  );
}

export default function Onboarding({
  voice,
  review,
  hello,
  api,
  status,
  connection,
  active,
  startPairing,
  finish,
}: Props) {
  const [step, setStep] = useState<Step>(startPairing ? "pair" : "welcome");
  const [attempt, setAttempt] = useState(0);
  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const { play, sound, stop } = voice;
  const ready = status === "ready" && !!connection;
  const clip =
    step === "hello"
      ? "personal"
      : step === "profile" && name.trim()
        ? "question"
        : step === "success" || step === "profile"
          ? "connected"
          : "welcome";

  const modal = step !== "welcome";
  const lost = step !== "pair" && modal && (!ready || connection !== link);

  const dictation = useDictation(step === "profile" && !lost);
  function microphone(field: "name" | "question") {
    const selected = dictation.active === field;
    const recording = selected && dictation.recording;
    const label =
      field === "name" ? "Speak your name" : "Speak your first question";
    return (
      <button
        type="button"
        className={styles.microphone}
        aria-pressed={recording}
        aria-label={recording ? "Stop recording" : label}
        disabled={!!dictation.active && !recording}
        onClick={() => {
          voice.pause();
          void dictation.record(field, (value) => {
            if (field === "question") setPrompt(value);
            else {
              setName(value);
              if (sound && !prompt.trim()) void play("question");
            }
          });
        }}
      >
        {recording ? (
          <Square size={16} fill="currentColor" />
        ) : selected ? (
          <LoaderCircle className={styles.loader} size={18} />
        ) : (
          <Mic size={19} />
        )}
        {recording ? "Stop" : "Speak"}
      </button>
    );
  }

  useEffect(() => {
    if (lost) {
      stop();
      return;
    }
    if (step === "welcome" && !attempt) {
      const timer = setTimeout(() => setStep("pair"), 5800);
      return () => clearTimeout(timer);
    }
    if (step === "pair" && ready) {
      const timer = setTimeout(() => {
        setLink(connection);
        setStep("success");
      }, 0);
      return () => clearTimeout(timer);
    }
    if (step === "success") {
      void play("connected");
      const timer = setTimeout(() => setStep("profile"), 2450);
      return () => clearTimeout(timer);
    }
  }, [step, attempt, ready, connection, play, lost, stop]);

  useEffect(() => {
    const el = dialog.current;
    if (!el || !modal) return;
    el.showModal();
    return () => el.close();
  }, [modal]);

  function close() {
    voice.pause();
    setName("");
    setPrompt("");
    setAttempt((n) => n + 1);
    setStep("welcome");
    setError("");
  }

  async function enter(activate: boolean) {
    if (busy || !ready || link !== connection) return;
    setBusy(true);
    setError("");
    try {
      if (activate && !active) {
        const response = await fetch(api + "/whatsapp/activate", {
          method: "POST",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok || (await response.json()).connection !== link)
          throw new Error();
      }
      finish({ name: name.trim(), prompt: prompt.trim(), connection: link });
    } catch {
      setError(
        "Couldn’t activate the agent. Check the connection and try again.",
      );
      setBusy(false);
    }
  }

  const soundButton = (
    <div className={styles.audioControls}>
      {sound && voice.state !== "playing" && voice.state !== "loading" && (
        <button
          className={styles.sound}
          type="button"
          onClick={() => play(clip, name.trim(), review)}
        >
          <Play size={15} />{" "}
          {voice.state === "error"
            ? "Retry audio"
            : voice.state === "ended"
              ? "Replay"
              : "Play greeting"}
        </button>
      )}
      <button
        className={styles.sound}
        type="button"
        aria-label={sound ? "Mute greetings" : "Enable greetings"}
        onClick={() => voice.toggle(clip, name.trim(), review)}
      >
        {!sound ? (
          <VolumeX size={21} />
        ) : voice.state === "loading" ? (
          <LoaderCircle size={20} className={styles.loader} />
        ) : (
          <Volume2 size={21} />
        )}
      </button>
    </div>
  );
  return (
    <main className={styles.screen}>
      <header className={styles.top}>
        <div className={styles.logo}>
          <AudioLines />
          Damco
        </div>
        {soundButton}
      </header>
      <section className={styles.hero}>
        <Companion />
        <h1>
          Welcome to <span>Damco</span>
        </h1>
        <p>
          Your WhatsApp AI agent for daily briefs,
          <br />
          quick answers, and voice chats.
        </p>
        <button
          className={styles.primary}
          onClick={() => {
            if (sound && voice.state === "blocked") void play("welcome");
            setStep("pair");
          }}
        >
          {ready ? "Continue" : "Connect WhatsApp"} <ArrowRight />
        </button>
        <button className={styles.secondary} onClick={() => finish()}>
          Explore first
        </button>
      </section>
      <footer className={styles.note}>
        <LockKeyhole size={15} /> AI voice · You control when capture starts.
      </footer>
      <dialog
        ref={dialog}
        className={styles.sheet}
        aria-labelledby="setup-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
      >
        <div className={styles.tools}>
          {lost || dictation.active ? <span /> : soundButton}
          <button aria-label="Close setup" disabled={busy} onClick={close}>
            <X size={20} />
          </button>
        </div>
        <div key={step} className={styles.content}>
          {lost ? (
            <>
              <h2 id="setup-title">Connection changed</h2>
              <p>Reconnect WhatsApp before continuing.</p>
              <button
                className={styles.primary}
                onClick={() => {
                  setName("");
                  setPrompt("");
                  setError("");
                  setStep("pair");
                }}
              >
                Reconnect <RefreshCw />
              </button>
            </>
          ) : step === "pair" ? (
            <Pairing
              key={attempt}
              api={api}
              retry={() => setAttempt((n) => n + 1)}
            />
          ) : step === "success" ? (
            <div className={styles.success} role="status">
              <span>
                <Check strokeWidth={3} />
              </span>
              <h2 id="setup-title">WhatsApp connected</h2>
              <p>Let’s make Damco yours.</p>
            </div>
          ) : step === "profile" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!name.trim() || dictation.active) return;
                if (sound) void play("personal", name.trim(), review);
                setStep("hello");
              }}
            >
              <div className={styles.badge}>
                <Check size={16} /> WhatsApp connected
              </div>
              <h2 id="setup-title">What should I call you?</h2>
              <div className={styles.fieldTitle}>
                <label htmlFor="profile-name">Your name</label>
                {microphone("name")}
              </div>
              <input
                id="profile-name"
                readOnly={dictation.active === "name"}
                required
                maxLength={50}
                pattern={String.raw`[\p{L}\p{M} .’'\-]*\p{L}[\p{L}\p{M} .’'\-]*`}
                title="Use letters, spaces, periods, apostrophes or hyphens"
                autoComplete="given-name"
                placeholder="e.g. Ajay"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <div className={styles.fieldTitle}>
                <label htmlFor="profile-question">
                  First question <small>Optional</small>
                </label>
                {microphone("question")}
              </div>
              <textarea
                id="profile-question"
                readOnly={dictation.active === "question"}
                maxLength={500}
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Which messages need a reply today?"
              />
              {dictation.active && <p role="status">{dictation.phase}</p>}
              {dictation.error && <p role="alert">{dictation.error}</p>}
              <p className={styles.fine}>
                OpenAI transcribes recordings. Your question stays a draft until
                you send it.{" "}
                {sound &&
                  "OpenAI uses your name and inbox status for the greeting."}
              </p>
              <button
                disabled={!name.trim() || !!dictation.active}
                className={styles.primary}
              >
                Continue <ArrowRight />
              </button>
            </form>
          ) : (
            step === "hello" && (
              <>
                <div className={styles.mini}>
                  <Companion />
                </div>
                <div role="status" className={styles.badge}>
                  {sound &&
                    (voice.state === "loading" ? (
                      "Preparing your AI greeting…"
                    ) : voice.state === "playing" ? (
                      <>
                        <AudioLines size={18} /> Damco is speaking
                      </>
                    ) : voice.state === "error" ? (
                      "Audio unavailable. Retry or continue below."
                    ) : (
                      ""
                    ))}
                </div>
                <h2 id="setup-title">
                  {hello}, {name.trim()}!
                </h2>
                <p>
                  I’m Damco, your WhatsApp AI agent. I’m here to help you catch
                  up, find important messages, and plan your day.
                </p>
                {!active && (
                  <p className={styles.fine}>
                    Activation captures new messages, including your replies.
                    Messages and briefs stay available for 24 hours. AI features
                    send chat content to your configured provider.
                  </p>
                )}
                {error && <p role="alert">{error}</p>}
                <button
                  className={styles.primary}
                  disabled={busy}
                  onClick={() => enter(true)}
                >
                  {busy ? "Opening…" : active ? "Open Damco" : "Activate agent"}{" "}
                  <ArrowRight />
                </button>
                {!active && (
                  <button
                    className={styles.secondary}
                    disabled={busy}
                    onClick={() => enter(false)}
                  >
                    Continue without activating
                  </button>
                )}
              </>
            )
          )}
        </div>
      </dialog>
    </main>
  );
}
