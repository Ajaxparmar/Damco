import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

// Local development shares the backend's key without exposing it to the browser.
export async function serverKey() {
  if (process.env.OPENAI_API_KEY) return process.env.OPENAI_API_KEY;
  const path = resolve(process.cwd(), "../backend/.env");
  const env = await readFile(path, "utf8").catch(() => "");
  return parseEnv(env).OPENAI_API_KEY;
}

export const model = process.env.OPENAI_REALTIME_MODEL || "gpt-realtime-2.1";
export const voice = "marin";

export function localDashboard(request: Request) {
  const host = request.headers.get("host");
  return (
    !!host &&
    /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host) &&
    request.headers.get("origin") === "http://" + host
  );
}
