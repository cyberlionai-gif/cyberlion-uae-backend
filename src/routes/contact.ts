import { Router, type IRouter } from "express";
import nodemailer, { type Transporter } from "nodemailer";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const RECIPIENT = "cyberlionai@gmail.com";
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 5;

type ContactBody = {
  name?: unknown;
  email?: unknown;
  interest?: unknown;
  message?: unknown;
};

type RateLimitEntry = {
  count: number;
  resetAt: number;
};

const rateLimits = new Map<string, RateLimitEntry>();
let transporter: Transporter | undefined;

function getTransporter(): Transporter | undefined {
  const user = process.env.GMAIL_USER;
  const appPassword = process.env.GMAIL_APP_PASSWORD?.replace(/\s/g, "");
  if (!user || !appPassword) return undefined;

  const host = process.env.GMAIL_SMTP_HOST ?? "smtp.gmail.com";
  const port = Number(process.env.GMAIL_SMTP_PORT ?? "465");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("GMAIL_SMTP_PORT must be a valid TCP port.");
  }

  transporter ??= nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass: appPassword },
  });
  return transporter;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidEmail(value: string): boolean {
  return (
    value.length <= 254 &&
    /^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value) &&
    !/[\r\n]/.test(value)
  );
}

function takeRateLimit(ip: string, now: number): boolean {
  for (const [key, entry] of rateLimits) {
    if (entry.resetAt <= now) rateLimits.delete(key);
  }

  const current = rateLimits.get(ip);
  if (!current) {
    rateLimits.set(ip, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
  } else if (current.count >= RATE_LIMIT_MAX_REQUESTS) {
    return false;
  } else {
    current.count += 1;
  }

  while (rateLimits.size > 10_000) {
    const oldestKey = rateLimits.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimits.delete(oldestKey);
  }
  return true;
}

router.post("/contact", async (req, res) => {
  let mailer: Transporter | undefined;
  try {
    mailer = getTransporter();
  } catch (error) {
    logger.error({ err: error }, "Invalid Gmail SMTP configuration");
    res.status(500).json({
      message: "The contact form is temporarily unavailable. Please try again later.",
    });
    return;
  }
  if (!mailer) {
    res.status(503).json({
      message: "The contact form is temporarily unavailable. Please try again later.",
    });
    return;
  }

  if (
    typeof req.body !== "object" ||
    req.body === null ||
    Array.isArray(req.body)
  ) {
    res.status(400).json({ message: "Please submit valid contact details." });
    return;
  }

  const body = req.body as ContactBody;
  if (
    !isNonEmptyString(body.name) ||
    !isNonEmptyString(body.email) ||
    !isNonEmptyString(body.message)
  ) {
    res.status(400).json({ message: "Please complete all required fields." });
    return;
  }

  const name = body.name.trim();
  const email = body.email.trim();
  const interest =
    typeof body.interest === "string" ? body.interest.trim() : "";
  const message = body.message.trim();

  if (
    name.length > 120 ||
    /[\r\n]/.test(name) ||
    !isValidEmail(email) ||
    interest.length > 160 ||
    /[\r\n]/.test(interest) ||
    message.length > 5000
  ) {
    res.status(400).json({
      message: "Please check your details and keep the message under 5,000 characters.",
    });
    return;
  }

  if (!takeRateLimit(req.ip || "unknown", Date.now())) {
    res.status(429).json({
      message: "Too many enquiries were sent from this connection. Please try again in 15 minutes.",
    });
    return;
  }

  try {
    await mailer.sendMail({
      from: process.env.GMAIL_USER,
      to: RECIPIENT,
      replyTo: { name, address: email },
      subject: `Website enquiry${interest ? `: ${interest}` : ""}`,
      text: [
        `Name: ${name}`,
        `Work email: ${email}`,
        `Area of interest: ${interest || "Not specified"}`,
        "",
        "Message:",
        message,
      ].join("\n"),
    });

    res.status(200).json({ message: "Thanks for getting in touch. Your enquiry has been sent." });
  } catch (error) {
    logger.error({ err: error }, "Failed to send website contact enquiry");
    res.status(502).json({
      message: "We couldn’t send your enquiry right now. Please try again shortly.",
    });
  }
});

export default router;
