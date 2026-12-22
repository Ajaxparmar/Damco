"use client";

import { useEffect, useRef, useState } from "react";
import { inboxState, openingEvent, salutation } from "./agent-greeting";
import { Companion } from "./companion";
import { Mic, PhoneOff } from "lucide-react";

type RecordRow = {
  id: string;
  chat: string;
  sender: string;
  group: boolean;
  text: string;
  timestamp: number;
};
type Snapshot = {
  connection?: string;
  activeSince?: number;
  synced?: number;
  messages?: RecordRow[];
  brief?: {
    created: string;
    summary: string;
    count: number;
    items: { kind: string; ids: string[] }[];
  };
};
type Call = { type: string; name: string; call_id: string; arguments: string };

// The dashboard already polls FastAPI. Only return the requested fields to voice.
async function lookup(call: Call, inbox: Snapshot, signal: AbortSignal) {
  if (call.name === "brief_chat") {
    if (!inbox.connection) return { error: "WhatsApp disconnected." };
    const args = JSON.parse(call.arguments);
    const api = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8001";
    const response = await fetch(api + "/agents/live/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        connection: inbox.connection,
        brief_chat: args.chat ?? "",
        question: args.question || "Summarize this chat",
      }),
      signal,
    });
    if (!response.ok) return { error: "Could not prepare this chat brief." };
    return response.json();
  }
  if (call.name === "get_brief")
    return inbox.brief && !["unreviewed", "empty"].includes(inboxState(inbox))
      ? { created: inbox.brief.created, summary: inbox.brief.summary }
      : { info: "No current brief. Check recent messages with find_messages." };
  if (call.name !== "find_messages") return { error: "Unknown tool" };
  const args = JSON.parse(call.arguments);
  const matches = (value: string, filter: unknown) =>
    !filter || value.toLowerCase().includes(String(filter).toLowerCase());
  const rows = (inbox.messages || [])
    .filter(
      (m) =>
        (!args.group || (m.group && matches(m.chat, args.group))) &&
        (matches(m.sender, args.contact) ||
          (!m.group && matches(m.chat, args.contact))) &&
        matches(m.text, args.keyword),
    )
    .reverse()
    .sort((a, b) => b.timestamp - a.timestamp);
  const start = Number.isSafeInteger(args.offset)
    ? Math.max(0, args.offset)
    : 0;
  return {
    total: rows.length,
    offset: start,
    messages: rows.slice(start, start + 15).map((m) => ({
      chat: m.chat,
      sender: m.sender,
      text: m.text.slice(0, 800),
      truncated: m.text.length > 800,
      timeIST: new Date(m.timestamp * 1000).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }),
    })),
  };
}

// Each strand follows a slightly different curve. Audio energy controls its height.
function Ribbon({
  streams,
  active,
}: {
  streams: React.RefObject<AnalyserNode[]>;
  active: boolean;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d");
    if (!ctx) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const samples = new Float32Array(512);
    let frame = 0,
      energy = 0;
    function draw(now: number) {
      const w = el.clientWidth,
        h = el.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(devicePixelRatio, 2);
      const c = ctx!;
      if (
        el.width !== Math.round(w * scale) ||
        el.height !== Math.round(h * scale)
      ) {
        el.width = Math.round(w * scale);
        el.height = Math.round(h * scale);
      }
      c.setTransform(scale, 0, 0, scale, 0, 0);
      c.clearRect(0, 0, w, h);
      let peak = 0;
      for (const analyser of streams.current) {
        analyser.getFloatTimeDomainData(samples);
        let total = 0;
        for (const sample of samples) total += sample * sample;
        peak = Math.max(peak, Math.sqrt(total / samples.length));
      }
      energy += (Math.min(1, peak * 8) - energy) * 0.22;
      const t = now / 1000;

      const colors = ["#16bea7", "#309fe5", "#8058f5", "#dc59b6"];
      for (let band = 0; band < 4; band++) {
        c.strokeStyle = colors[band];
        for (let i = 0; i < 16; i++) {
          const offset = i / 15;
          c.globalAlpha = i === 0 ? 0.85 : 0.17;
          c.lineWidth = i === 0 ? 1.6 : 0.9;
          c.beginPath();
          for (let x = 0; x <= 240; x++) {
            const u = x / 240;
            const phase = band * 1.6 + offset * 1.5;
            const envelope = Math.sin(u * Math.PI) ** 2;
            const y =
              Math.sin(11 * u + t * 1.7 + phase) * 0.62 +
              Math.cos(18 * u - t * 1.25 + phase * 0.6) * 0.38;
            c.lineTo(u * w, h * (0.5 + envelope * y * (0.29 + energy * 0.2)));
          }
          c.stroke();
        }
      }
      if (active && !reduced.matches) frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      draw(0);
    });
    resize.observe(el);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [active, streams]);
  return <canvas ref={canvas} className="ribbon" aria-hidden="true" />;
}

export function Voice({
  name,
  onStart,
  inbox,
  onTranscript,
}: {
  name?: string;
  onStart: () => void;
  inbox: Snapshot;
  onTranscript: (id: string, text: string, done: boolean) => void;
}) {
  const streams = useRef<AnalyserNode[]>([]);
  const available =
    !!inbox.connection && (!!inbox.activeSince || !!inbox.messages?.length);
  const panel = useRef<HTMLDivElement>(null);
  const current = useRef(inbox);
  useEffect(() => {
    current.current = inbox;
  }, [inbox]);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const session = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      session.current?.abort();
    },
    [],
  );

  function end() {
    session.current?.abort();
    session.current = null;

    setStatus("");
  }

  async function start() {
    if (session.current) return;
    onStart();
    const controller = new AbortController();
    session.current = controller;
    const { signal } = controller;
    setError("");

    setStatus("Connecting…");
    const partials = new Map<string, string>();
    signal.addEventListener("abort", () => {
      for (const [id, text] of partials) onTranscript(id, text, true);
    });
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "Escape") end();
      },
      { signal },
    );
    const stop = (message = "") => {
      if (signal.aborted) return;
      end();
      setError(message);
    };
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection)
        throw new Error(
          "Use a browser with microphone and WebRTC support on localhost.",
        );
      // A hidden mobile chat must never keep recording.
      const observer = new ResizeObserver(() => {
        if (!panel.current?.offsetWidth) stop();
      });
      if (panel.current) observer.observe(panel.current);
      signal.addEventListener("abort", () => observer.disconnect());
      const context = window.AudioContext ? new AudioContext() : null;
      signal.addEventListener("abort", () => {
        streams.current = [];
        void context?.close();
      });
      function monitor(stream: MediaStream) {
        if (!context || !(stream instanceof MediaStream) || signal.aborted)
          return;
        const analyser = context.createAnalyser();
        analyser.fftSize = 512;
        context.createMediaStreamSource(stream).connect(analyser);
        streams.current.push(analyser);
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      const release = () => stream.getTracks().forEach((t) => t.stop());
      if (signal.aborted) {
        release();
        return;
      }
      signal.addEventListener("abort", release);
      monitor(stream);
      const pc = new RTCPeerConnection();
      const audio = new Audio();
      audio.autoplay = true;
      const timeout = setTimeout(
        () => stop("Voice connection timed out."),
        30000,
      );
      signal.addEventListener("abort", () => {
        clearTimeout(timeout);
        pc.close();
        audio.pause();
        audio.srcObject = null;
      });
      window.addEventListener("pagehide", () => stop(), { signal });
      // Keep background speech from interrupting Milla’s first turn.
      const [microphone] = stream.getAudioTracks();
      microphone.enabled = false;
      microphone.onended = () => stop();
      pc.ontrack = ({ track }) => {
        audio.srcObject = new MediaStream([track]);
        monitor(audio.srcObject);
        audio.play().catch(() => stop("Allow audio playback and try again."));
      };
      pc.onconnectionstatechange = () => {
        if (["disconnected", "failed", "closed"].includes(pc.connectionState))
          stop("Voice disconnected.");
      };
      pc.addTrack(microphone, stream);
      const channel = pc.createDataChannel("oai-events");
      channel.onopen = () => {
        if (signal.aborted) return;
        setStatus("Greeting you…");
        channel.send(
          JSON.stringify(openingEvent(name ?? "", current.current, new Date())),
        );
      };
      channel.onclose = () => stop("Voice disconnected.");
      channel.onmessage = async ({ data }) => {
        if (signal.aborted) return;
        const event = JSON.parse(data);
        if (event.type === "response.output_audio_transcript.delta") {
          const text = (partials.get(event.item_id) || "") + event.delta;
          partials.set(event.item_id, text);
          onTranscript(event.item_id, text, false);
          return;
        }
        if (event.type === "response.output_audio_transcript.done") {
          onTranscript(
            event.item_id,
            event.transcript || partials.get(event.item_id) || "",
            true,
          );
          partials.delete(event.item_id);
          return;
        }
        if (event.type === "error" || event.response?.status === "failed") {
          stop("Voice session failed. Try connecting again.");
          return;
        }
        if (event.type === "output_audio_buffer.started") setStatus("Speaking");
        if (
          event.type === "output_audio_buffer.stopped" ||
          event.type === "output_audio_buffer.cleared"
        ) {
          clearTimeout(timeout);
          microphone.enabled = true;
          setStatus("Listening");
        }
        if (
          event.type === "input_audio_buffer.speech_started" &&
          microphone.enabled
        )
          setStatus("Listening");
        if (
          event.type !== "response.done" ||
          event.response.status !== "completed"
        )
          return;
        const calls: Call[] = event.response.output.filter(
          (item: Call) => item.type === "function_call",
        );
        if (!calls.length) return;
        setStatus("Checking chats…");
        for (const call of calls) {
          let output;
          try {
            output = await lookup(call, current.current, signal);
          } catch {
            output = { error: "Could not retrieve the requested information." };
          }
          if (signal.aborted || channel.readyState !== "open") return;
          channel.send(
            JSON.stringify({
              type: "conversation.item.create",
              item: {
                type: "function_call_output",
                call_id: call.call_id,
                output: JSON.stringify(output),
              },
            }),
          );
        }
        channel.send(JSON.stringify({ type: "response.create" }));
      };
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      const response = await fetch("/api/voice", {
        method: "POST",
        headers: { "Content-Type": "application/sdp" },
        body: offer.sdp,
        signal,
      });
      const sdp = await response.text();
      if (!response.ok)
        throw new Error(
          response.status === 502 || response.status === 503
            ? sdp
            : "Unable to start voice mode.",
        );
      await pc.setRemoteDescription({ type: "answer", sdp });
    } catch (err) {
      stop(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Allow microphone access to start voice."
          : err instanceof Error
            ? err.message
            : "Cannot start voice.",
      );
    }
  }

  const hello = inbox.synced ? salutation(new Date(inbox.synced)) : "Hello";
  return (
    <div ref={panel} className="voice-launch">
      <div className="voice-hero">
        {status ? <Ribbon streams={streams} active /> : <Companion />}
      </div>
      <h1 className="voice-title" aria-live="polite">
        {status || (name ? `${hello}, ${name}` : "Meet Milla")}
      </h1>
      <div className="voice-controls">
        {status ? (
          <>
            <button type="button" className="voice-end" onClick={end}>
              <PhoneOff size={17} /> End voice
            </button>
          </>
        ) : (
          <button
            type="button"
            className="voice-start"
            disabled={!available}
            onClick={start}
          >
            <Mic size={17} /> Talk to Milla
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <p className="voice-note">
          {!available ? (
            "Connect WhatsApp and activate the agent to talk to Milla."
          ) : (
            <>
              AI voice shares audio and requested chats with OpenAI.
              <br />
              Usage charges may apply.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
