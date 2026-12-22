import { useEffect, useRef, useState } from "react";

type Field = "name" | "question";
const phases = {
  starting: "Starting microphone…",
  listening: "Listening… Tap Stop when finished.",
  transcribing: "Transcribing…",
};
type Session = { controller: AbortController; recorder?: MediaRecorder };

export function useDictation(enabled: boolean) {
  const current = useRef<Session | null>(null);
  const [active, setActive] = useState<Field>();
  const [phase, setPhase] = useState<keyof typeof phases>("starting");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    function cancel() {
      current.current?.controller.abort();
      current.current = null;
      setActive(undefined);
      setError("");
    }
    window.addEventListener("pagehide", cancel);
    return () => {
      window.removeEventListener("pagehide", cancel);
      cancel();
    };
  }, [enabled]);

  async function record(field: Field, accept: (value: string) => void) {
    if (current.current) {
      const recorder = current.current.recorder;
      if (recorder?.state === "recording") recorder.stop();
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const session: Session = { controller };
    current.current = session;
    setActive(field);
    setPhase("starting");
    setError("");
    let stream: MediaStream | undefined;
    const release = () => stream?.getTracks().forEach((track) => track.stop());
    let failure =
      "Microphone unavailable. Allow microphone access or type instead.";
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (signal.aborted) return;
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4"].find((type) =>
        MediaRecorder.isTypeSupported(type),
      );
      if (!mimeType) throw new Error();
      const recorder = new MediaRecorder(stream, { mimeType });
      session.recorder = recorder;
      const audio = await new Promise<Blob>((resolve, reject) => {
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => chunks.push(e.data);
        recorder.onerror = () => reject(new Error());
        recorder.start();
        const timer = setTimeout(
          () => {
            if (recorder.state === "recording") recorder.stop();
          },
          field === "name" ? 10000 : 30000,
        );
        const cancel = () => {
          clearTimeout(timer);
          if (recorder.state === "recording") recorder.stop();
          release();
        };
        signal.addEventListener("abort", cancel, { once: true });
        recorder.onstop = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", cancel);
          resolve(new Blob(chunks, { type: mimeType }));
        };
        setPhase("listening");
      });
      release();
      if (signal.aborted) return;
      setPhase("transcribing");
      failure = "Couldn’t hear that clearly. Try again or type instead.";
      if (!audio.size) throw new Error();
      const response = await fetch("/api/voice/transcribe", {
        method: "POST",
        body: audio,
        signal,
      });
      if (!response.ok) throw new Error();
      const { text } = await response.json();
      const value =
        field === "name"
          ? text
              .replace(/^(?:my name is|i['’]m|i am|call me)\s+/i, "")
              .replace(/[.!?,]+$/, "")
              .trim()
          : text.trim();
      if (!value || signal.aborted) throw new Error();
      if (value.length > (field === "name" ? 50 : 500)) {
        setError("That was too long. Try a shorter recording.");
        return;
      }
      accept(value);
    } catch {
      if (!signal.aborted) setError(failure);
    } finally {
      release();
      if (current.current === session) {
        current.current = null;
        setActive(undefined);
      }
    }
  }
  return {
    active,
    record,
    error,
    phase: phases[phase],
    recording: phase === "listening" && !!active,
  };
}
