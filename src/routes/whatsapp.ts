import { createHmac, timingSafeEqual } from "node:crypto";
import { Router, type IRouter } from "express";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_TRACKED_SENDERS = 1000;
const MAX_TRACKED_MESSAGES = 2000;

type LeadSession =
  | { step: "name"; updatedAt: number }
  | { step: "service"; name: string; updatedAt: number }
  | { step: "details"; name: string; service: string; updatedAt: number };

type WhatsAppMessage = {
  id: string;
  from: string;
  type: string;
  text?: string;
};

const sessions = new Map<string, LeadSession>();
const optedOutSenders = new Map<string, number>();
const processedMessages = new Map<string, number>();

function getConfig() {
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
  const appSecret = process.env.WHATSAPP_APP_SECRET;
  const graphApiVersion = process.env.WHATSAPP_GRAPH_API_VERSION;

  if (
    !phoneNumberId ||
    !accessToken ||
    !verifyToken ||
    !appSecret ||
    !graphApiVersion
  ) {
    return undefined;
  }

  if (!/^v\d+\.\d+$/.test(graphApiVersion)) {
    throw new Error("WHATSAPP_GRAPH_API_VERSION must look like vNN.N.");
  }

  return {
    phoneNumberId,
    accessToken,
    verifyToken,
    appSecret,
    graphApiVersion,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getArray(record: Record<string, unknown>, key: string): unknown[] {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}

function getString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function getIncomingMessages(payload: unknown): WhatsAppMessage[] {
  if (!isRecord(payload)) return [];

  const messages: WhatsAppMessage[] = [];
  for (const entry of getArray(payload, "entry")) {
    if (!isRecord(entry)) continue;
    for (const change of getArray(entry, "changes")) {
      if (!isRecord(change) || !isRecord(change.value)) continue;
      for (const message of getArray(change.value, "messages")) {
        if (!isRecord(message)) continue;
        const id = getString(message, "id");
        const from = getString(message, "from");
        const type = getString(message, "type");
        if (!id || !from || !type) continue;

        const text = isRecord(message.text)
          ? getString(message.text, "body")
          : undefined;
        messages.push({ id, from, type, text });
      }
    }
  }
  return messages;
}

function pruneExpiredEntries<T>(entries: Map<string, T>, now: number): void {
  for (const [key, value] of entries) {
    const updatedAt =
      typeof value === "number"
        ? value
        : (value as LeadSession).updatedAt;
    if (now - updatedAt > SESSION_TTL_MS) entries.delete(key);
  }
}

function limitEntries<T>(entries: Map<string, T>, limit: number): void {
  while (entries.size > limit) {
    const oldestKey = entries.keys().next().value;
    if (oldestKey === undefined) return;
    entries.delete(oldestKey);
  }
}

function startLeadFlow(sender: string, now: number): string {
  sessions.set(sender, { step: "name", updatedAt: now });
  limitEntries(sessions, MAX_TRACKED_SENDERS);
  return "I can help get your project enquiry to the right person. What name should I use?";
}

function getReply(sender: string, incomingText: string, now: number): string | undefined {
  pruneExpiredEntries(sessions, now);
  pruneExpiredEntries(optedOutSenders, now);

  const text = incomingText.trim().slice(0, 1000);
  const normalized = text.toLowerCase();
  if (!text) {
    return "Please send a text message. I can help with our services, location, pricing, or a project enquiry.";
  }

  if (["stop", "unsubscribe", "quit"].includes(normalized)) {
    sessions.delete(sender);
    optedOutSenders.set(sender, now);
    limitEntries(optedOutSenders, MAX_TRACKED_SENDERS);
    return "Understood. Automated replies are paused for this chat. Send START if you want to resume.";
  }

  if (normalized === "start") optedOutSenders.delete(sender);
  if (optedOutSenders.has(sender)) return undefined;

  if (
    ["hi", "hello", "hey", "help", "menu", "start"].includes(normalized)
  ) {
    return "Hi! I’m Cyber Lion’s WhatsApp assistant. I can answer questions about our services, location and pricing, or help with a project enquiry. Send SERVICES, LOCATION, PRICING or PROJECT to get started.";
  }

  if (/\b(services|what do you do|offerings)\b/.test(normalized)) {
    return "We help businesses with GIS and location intelligence, logistics and workshop systems, facilities and construction workflows, AI automation and chatbots, and custom software. Send PROJECT if you’d like to discuss a specific need.";
  }

  if (/\b(location|where|dubai|uae)\b/.test(normalized)) {
    return "Cyber Lion Solutions is based in Dubai and works with businesses across the UAE.";
  }

  if (/\b(pricing|price|cost|quote)\b/.test(normalized)) {
    return "Pricing depends on the scope and requirements, so we don’t quote a fixed price here. Send PROJECT and I’ll collect a few details so the team can follow up.";
  }

  if (/\b(human|person|team|agent)\b/.test(normalized)) {
    return "I can help the team understand what you need. Send PROJECT to share a few details, and a team member can continue the conversation here.";
  }

  if (/\b(project|lead|contact|enquir(y|ies)|inquir(y|ies)|consultation|interested)\b/.test(normalized)) {
    return startLeadFlow(sender, now);
  }

  const session = sessions.get(sender);
  if (session?.step === "name") {
    const name = text.slice(0, 120);
    sessions.set(sender, { step: "service", name, updatedAt: now });
    return `Thanks, ${name}. What service or business challenge would you like help with?`;
  }

  if (session?.step === "service") {
    const service = text.slice(0, 160);
    sessions.set(sender, {
      step: "details",
      name: session.name,
      service,
      updatedAt: now,
    });
    return "Please briefly describe what you’re trying to improve. Don’t include passwords, payment details, or other sensitive information.";
  }

  if (session?.step === "details") {
    sessions.delete(sender);
    return `Thanks, ${session.name}. I’ve captured your enquiry about ${session.service} in this WhatsApp conversation. A team member can follow up here. This chatbot does not save leads to a separate project database.`;
  }

  return "I can answer questions about our services, Dubai/UAE location and pricing, or collect a project enquiry. Send SERVICES, LOCATION, PRICING or PROJECT.";
}

async function sendTextMessage(
  recipient: string,
  body: string,
  config: NonNullable<ReturnType<typeof getConfig>>,
): Promise<void> {
  const response = await fetch(
    `https://graph.facebook.com/${config.graphApiVersion}/${config.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { preview_url: false, body },
      }),
      signal: AbortSignal.timeout(10_000),
    },
  );

  if (!response.ok) {
    throw new Error(`WhatsApp Graph API returned HTTP ${response.status}.`);
  }
}

router.get("/whatsapp/webhook", (req, res) => {
  let config: ReturnType<typeof getConfig>;
  try {
    config = getConfig();
  } catch (error) {
    logger.error({ err: error }, "Invalid WhatsApp configuration");
    res.status(500).send("WhatsApp configuration is invalid.");
    return;
  }

  if (!config) {
    res.status(503).send("WhatsApp integration is not configured.");
    return;
  }

  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (
    mode === "subscribe" &&
    token === config.verifyToken &&
    typeof challenge === "string"
  ) {
    res.status(200).send(challenge);
    return;
  }

  res.sendStatus(403);
});

router.post("/whatsapp/webhook", async (req, res) => {
  let config: ReturnType<typeof getConfig>;
  try {
    config = getConfig();
  } catch (error) {
    logger.error({ err: error }, "Invalid WhatsApp configuration");
    res.status(500).send("WhatsApp configuration is invalid.");
    return;
  }

  if (!config) {
    res.status(503).send("WhatsApp integration is not configured.");
    return;
  }

  const signature = req.header("x-hub-signature-256");
  if (!signature?.startsWith("sha256=") || !Buffer.isBuffer(req.body)) {
    res.sendStatus(401);
    return;
  }

  const expected = createHmac("sha256", config.appSecret)
    .update(req.body)
    .digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature.slice("sha256=".length), "hex");
  } catch {
    res.sendStatus(401);
    return;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    res.sendStatus(401);
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(req.body.toString("utf8")) as unknown;
  } catch {
    res.status(400).send("Invalid JSON payload.");
    return;
  }

  const messages = getIncomingMessages(payload);
  const now = Date.now();
  pruneExpiredEntries(processedMessages, now);

  try {
    for (const message of messages) {
      if (processedMessages.has(message.id)) continue;

      const previousSession = sessions.get(message.from);
      const previousOptOut = optedOutSenders.get(message.from);
      const reply =
        message.type === "text"
          ? getReply(message.from, message.text ?? "", now)
          : "I can currently help with text messages. Please send your question or project enquiry as text.";
      try {
        if (reply) await sendTextMessage(message.from, reply, config);
      } catch (error) {
        if (previousSession) sessions.set(message.from, previousSession);
        else sessions.delete(message.from);
        if (previousOptOut !== undefined) {
          optedOutSenders.set(message.from, previousOptOut);
        } else {
          optedOutSenders.delete(message.from);
        }
        throw error;
      }

      processedMessages.set(message.id, now);
      limitEntries(processedMessages, MAX_TRACKED_MESSAGES);
    }
  } catch (error) {
    logger.error(
      { err: error, messageCount: messages.length },
      "Failed to process a WhatsApp webhook message",
    );
    res.status(502).send("Could not process WhatsApp message.");
    return;
  }

  res.sendStatus(200);
});

export default router;
