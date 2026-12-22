import { test } from "node:test";
import assert from "node:assert/strict";
import {
  salutation,
  welcomeGreeting,
  greeting,
  inboxState,
  openingEvent,
} from "../app/agent-greeting.ts";

const now = new Date("2026-12-22T04:00:00Z");
const messages = [
  { id: "a", timestamp: now.getTime() / 1000 - 10, text: "Private text" },
];
const brief = {
  count: 1,
  created: now.toISOString(),
  items: [{ kind: "Urgent", ids: ["a"] }],
};

test("uses IST, including noon and evening boundaries", () => {
  for (const [utc, expected] of [
    ["06:29", "morning"],
    ["06:30", "afternoon"],
    ["11:29", "afternoon"],
    ["11:30", "evening"],
    ["18:30", "morning"],
  ]) {
    assert.equal(
      salutation(new Date("2026-12-22T" + utc + ":00Z")),
      "Good " + expected,
    );
  }
});

test("only a current brief can flag important messages", () => {
  assert.equal(inboxState({ messages, brief }), "important");
  assert.equal(
    inboxState({
      messages,
      brief: { ...brief, items: [{ kind: "Reply needed", ids: ["a"] }] },
    }),
    "important",
  );
  assert.equal(
    inboxState({
      messages,
      brief: { ...brief, items: [{ kind: "FYI", ids: ["a"] }] },
    }),
    "routine",
  );
  assert.equal(
    inboxState({ messages, brief: { ...brief, count: 2 } }),
    "unreviewed",
  );
  assert.equal(
    inboxState({ messages, brief: { ...brief, created: "2023-01-01" } }),
    "unreviewed",
  );
  assert.equal(
    inboxState({
      messages,
      brief: { ...brief, items: [{ kind: "Urgent", ids: ["expired"] }] },
    }),
    "unreviewed",
  );
  assert.equal(inboxState({ messages }), "unreviewed");
  assert.equal(inboxState({ messages: [], brief }), "empty");
});

test("first voice response greets by name without sharing chat content", () => {
  const event = openingEvent("Ajay", { messages, brief }, now);
  assert.equal(event.type, "response.create");
  assert.equal(event.response.tool_choice, "none");
  assert.match(event.response.instructions, /Good morning, Ajay/);
  assert.match(event.response.instructions, /attention/);
  assert.doesNotMatch(JSON.stringify(event), /Private text/);
  assert.match(greeting("", "empty", now), /^Good morning\. I’m Milla/);
});

test("only the setup greeting directs users to Open Damco", () => {
  assert.equal(
    welcomeGreeting("Ajay", now),
    "Good morning, Ajay. I’m Milla, your WhatsApp agent. Click Open Damco to continue.",
  );
  assert.doesNotMatch(
    openingEvent("Ajay", { messages }, now).response.instructions,
    /Open Damco/,
  );
});
