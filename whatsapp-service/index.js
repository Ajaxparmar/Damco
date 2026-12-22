const { createHash } = require("node:crypto");
const fs = require("node:fs");
const readline = require("node:readline");
const QRCode = require("qrcode");
const { Client, LocalAuth } = require("whatsapp-web.js");

// FastAPI owns this process. Only JSON responses go to stdout.
console.log = console.error;
process.umask(0o077);
const chrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
let client;
let status = "disconnected";
let reason;
let qr = null;
let activeSince = 0;
let connection = null;
const inbox = new Map();

function capture(message) {
  const timestamp = message.timestamp;
  const chatId = message.fromMe ? message.to : message.from;
  const id = message.id._serialized;
  if (!activeSince || timestamp < activeSince || inbox.has(id)) return;
  if (!chatId || !/@(g\.us|c\.us|lid)$/.test(chatId) || message.isStatus)
    return;
  if (
    [
      "notification_template",
      "e2e_notification",
      "revoked",
      "protocol",
    ].includes(message.type)
  )
    return;

  const group = chatId.endsWith("@g.us");
  const senderId = message.author || message.from;
  const row = {
    id,
    chatId,
    timestamp,
    group,
    chat: chatId.split("@")[0],
    sender: message.fromMe ? "You" : senderId.split("@")[0],
    text: message.body || "[" + message.type + "]",
  };
  inbox.set(id, row);
  // Show the message immediately, even if WhatsApp cannot resolve a name.
  message
    .getChat()
    .then((chat) => {
      if (chat?.name) row.chat = chat.name;
    })
    .catch(() => {});
  if (!message.fromMe) {
    message
      .getContact()
      .then((contact) => {
        row.sender = contact?.name || contact?.pushname || row.sender;
      })
      .catch(() => {});
  }
}

function prune() {
  const cutoff = Date.now() / 1000 - 86400;
  for (const [id, message] of inbox) {
    if (message.timestamp < cutoff) inbox.delete(id);
  }
}
setInterval(prune, 60000).unref();

async function connect() {
  if (client && !["disconnected", "error"].includes(status)) return;
  await client?.destroy().catch(() => {});
  const current = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: fs.existsSync(chrome) ? { executablePath: chrome } : {},
  });
  client = current;

  function update(state, code = null, failure) {
    if (current !== client) return;
    if (state !== "ready") {
      activeSince = 0;
      connection = null;
      inbox.clear();
    } else if (!connection) {
      connection = require("node:crypto").randomUUID();
    }
    status = state;
    reason = failure;
    qr = code;
  }

  update("starting");
  current.on("message_create", (message) => {
    if (current === client && status === "ready") capture(message);
  });
  current.on("qr", (code) => update("scan", code));
  current.on("authenticated", () => update("syncing"));
  current.on("ready", () => update("ready"));
  current.on("disconnected", () => update("disconnected"));
  current.on("auth_failure", () => update("error"));
  current.initialize().catch((error) => {
    console.error(
      "WhatsApp startup failed:",
      error.name,
      error.message.split("\n")[0],
    );
    const busy = /browser is already running|ProcessSingleton|SingletonLock/i.test(error.message);
    update("error", null, busy ? "profile_busy" : "startup_failed");
  });
}

async function handle(command) {
  if (command === "connect") await connect();
  if (command === "qr" && qr) {
    const image = await QRCode.toDataURL(qr, { width: 320 });
    return { status, image };
  }
  if (status === "ready") {
    if (command === "activate" && !activeSince)
      activeSince = Math.floor(Date.now() / 1000);
    if (command === "pause") activeSince = 0;
    if (command === "inbox") {
      prune();
      // Stable across reconnects. FastAPI strips this internal key before responding.
      const wid = client.info?.wid?._serialized;
      if (!wid) throw new Error("Linked account unavailable");
      const account = createHash("sha256").update(wid).digest("hex");
      return { status, connection, activeSince, account, messages: [...inbox.values()] };
    }
  }
  if (command === "chats") {
    if (status !== "ready") return { status };
    const chats = await client.getChats();
    return {
      status,
      chats: chats
        .filter(
          (chat) =>
            !chat.isChannel && !chat.id._serialized.endsWith("@broadcast"),
        )
        .map((chat) => ({
          id: chat.id._serialized,
          name: chat.name,
          is_group: chat.isGroup,
          unread_count: chat.unreadCount,
        })),
    };
  }
  return { status, connection, activeSince, reason };
}

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await client?.destroy().catch(() => {});
  process.exit(0);
}

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

async function run() {
  const input = readline.createInterface({ input: process.stdin });
  for await (const command of input) {
    try {
      process.stdout.write(JSON.stringify(await handle(command)) + "\n");
    } catch {
      process.stdout.write('{"error":"WhatsApp request failed"}\n');
    }
  }
  await shutdown();
}

run();
