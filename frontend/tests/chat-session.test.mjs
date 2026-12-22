import { test } from "node:test";
import assert from "node:assert/strict";
import { readChat, saveChat } from "../app/chat-session.ts";

const turn = {
  question: "What changed?",
  reply: "The time changed.",
  created: Date.now(),
};
const voice = { ...turn, question: "", voiceId: "v1" };
const session = {
  history: [turn, voice],
  draft: "When?",
  page: "Chats",
  chat: "team",
  open: true,
};

test("restores only the same connection's completed text and voice turns", () => {
  const storage = new Map();
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      setItem: (key, value) => storage.set(key, value),
      getItem: (key) => storage.get(key),
    },
  });
  saveChat("one", {
    ...session,
    history: [
      turn,
      voice,
      { ...voice, typing: true, voiceId: "unfinished" },
      { ...turn, created: Date.now() - 86400001 },
    ],
  });
  assert.deepEqual(readChat("one"), session);
  assert.equal(readChat("two"), undefined);
  assert.equal(readChat(), undefined);
  assert.equal(storage.size, 1);
  const [key, value] = [...storage.entries()][0];
  storage.set(key, JSON.stringify({ ...JSON.parse(value), savedAt: 0 }));
  assert.equal(readChat("one"), undefined);
  storage.set(key, "invalid");
  assert.equal(readChat("one"), undefined);
});

test("blocked session storage leaves chat usable in memory", () => {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    get() {
      throw new Error("storage denied");
    },
  });
  assert.doesNotThrow(() => saveChat("one", session));
  assert.equal(readChat("one"), undefined);
});
