"use client";

import { salutation, type InboxState } from "./agent-greeting";
import { useCallback, useEffect, useRef, useState } from "react";

type Clip = "welcome" | "connected" | "question" | "personal" | "inbox";
type Playback = "loading" | "playing" | "ended" | "blocked" | "error";

// The fixed clips were recorded with the same Realtime voice as live chat.
// Decode the personalized response as 24 kHz mono signed PCM16.
async function loadClip(
  context: AudioContext,
  clip: Clip,
  name: string,
  inboxState: InboxState,
) {
  if (clip !== "personal" && clip !== "inbox") {
    const response = await fetch(`/voice/${clip}.wav`, { cache: "no-cache" });
    if (!response.ok) throw new Error("Greeting unavailable");
    return context.decodeAudioData(await response.arrayBuffer());
  }
  const response = await fetch("/api/voice/greeting", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      clip,
      inboxState: clip === "inbox" ? inboxState : undefined,
    }),
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok) throw new Error("Personal greeting unavailable");
  const pcm = new Int16Array(await response.arrayBuffer());
  const audio = context.createBuffer(1, pcm.length, 24000);
  const samples = audio.getChannelData(0);
  for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
  return audio;
}

export function useGreeting(autoplay: boolean) {
  const ctx = useRef<AudioContext | null>(null);
  const source = useRef<AudioBufferSourceNode | null>(null);
  const request = useRef(0);
  const cache = useRef(new Map<string, Promise<AudioBuffer>>());
  const [state, setState] = useState<Playback>(
    autoplay ? "loading" : "blocked",
  );
  const [sound, setSound] = useState(true);
  const muted = useRef(false);

  const stop = useCallback(() => {
    request.current++;
    source.current?.stop();
    source.current = null;
  }, []);

  const play = useCallback(
    async (clip: Clip, name = "", inboxState: InboxState = "empty") => {
      if (muted.current) return;
      stop();
      const id = request.current;
      const key =
        clip === "personal" || clip === "inbox"
          ? JSON.stringify([clip, name, inboxState, salutation(new Date())])
          : clip;
      setState("loading");
      try {
        const context = (ctx.current ??= new AudioContext());
        if (context.state !== "running") {
          // A blocked resume can stay pending until the first gesture.
          await Promise.race([
            context.resume(),
            new Promise((resolve) => setTimeout(resolve, 300)),
          ]);
          if (id !== request.current) return;
          if (context.state === "suspended") {
            setState("blocked");
            return;
          }
        }
        const clipData =
          cache.current.get(key) ?? loadClip(context, clip, name, inboxState);
        cache.current.set(key, clipData);
        const buffer = await clipData;
        if (id !== request.current) return;
        const node = context.createBufferSource();
        node.buffer = buffer;
        node.connect(context.destination);
        source.current = node;
        node.onended = () => {
          if (id === request.current) {
            source.current = null;
            setState("ended");
          }
        };
        node.start();
        setState("playing");
      } catch {
        cache.current.delete(key);
        if (id === request.current) setState("error");
      }
    },
    [stop],
  );

  useEffect(() => {
    const timer = autoplay ? setTimeout(() => play("welcome"), 100) : undefined;
    return () => clearTimeout(timer);
  }, [autoplay, play]);

  useEffect(() => {
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
      void ctx.current?.close();
      ctx.current = null;
    };
  }, [stop]);

  function toggle(clip: Clip, name: string) {
    muted.current = sound;
    setSound(!sound);
    if (sound) stop();
    else void play(clip, name);
  }
  function pause() {
    stop();
    setState("blocked");
  }
  return { state, sound, toggle, play, stop, pause };
}
