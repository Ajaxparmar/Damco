import { localDashboard, serverKey } from "../shared";

const limit = 4 * 1024 * 1024;
const formats = new Map([
  ["audio/webm", "webm"],
  ["audio/mp4", "mp4"],
  ["audio/wav", "wav"],
]);

export async function POST(request: Request) {
  if (!localDashboard(request)) return new Response(null, { status: 403 });
  const format = formats.get(
    request.headers.get("content-type")?.split(";")[0] ?? "",
  );
  if (!format) return new Response(null, { status: 415 });
  const length = Number(request.headers.get("content-length"));
  if (!length || length > limit) return new Response(null, { status: 413 });
  const audio = await request.blob();
  if (!audio.size || audio.size > limit)
    return new Response(null, { status: 400 });
  const key = await serverKey();
  if (!key) return new Response(null, { status: 503 });
  const form = new FormData();
  form.set("model", "gpt-4o-mini-transcribe");
  form.set("file", audio, "speech." + format);
  try {
    const response = await fetch(
      "https://api.openai.com/v1/audio/transcriptions",
      {
        method: "POST",
        headers: { Authorization: "Bearer " + key },
        body: form,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(20000)]),
      },
    );
    if (!response.ok) throw new Error();
    const { text } = await response.json();
    if (typeof text !== "string" || !text.trim())
      return new Response(null, { status: 422 });
    return Response.json(
      { text: text.trim() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return new Response(null, { status: 502 });
  }
}
