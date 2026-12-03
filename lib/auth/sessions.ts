import { createHmac, timingSafeEqual } from "node:crypto";
import { readCookie, sessionCookie } from "@/lib/cookies";
import { ApiError } from "@/lib/errors";
import { config } from "@/lib/config";
import { getTokenById } from "./tokens";

type Subject = "admin" | `chat:${string}`;

function signature(payload: string) {
  return createHmac("sha256", config().SESSION_SECRET).update(payload).digest("base64url");
}

export function signSession(subject: Subject, expiresAt: number) {
  const payload = `${subject}.${expiresAt}`;
  return `${payload}.${signature(payload)}`;
}

function verifiedSubject(value?: string) {
  const match = value?.match(/^(admin|chat:[0-9a-f]{32})\.(\d{1,16})\.([\w-]{43})$/);
  if (!match) {
    return null;
  }
  const [, subject, expires, supplied] = match;
  if (Number(expires) <= Date.now()) {
    return null;
  }
  const expected = signature(`${subject}.${expires}`);
  return timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)) ? subject : null;
}

export function verifyAdminSession(value?: string) {
  return verifiedSubject(value) === "admin";
}

export function verifyChatSession(value?: string) {
  const subject = verifiedSubject(value);
  return subject?.startsWith("chat:") ? getTokenById(subject.slice(5), "chat") : null;
}

// Chat sessions last at most 7 days and never outlive the token they were issued for.
export function chatSessionCookie(token: { id: string; expiresAt: number | null }) {
  const now = Date.now();
  const expires = Math.min(token.expiresAt ?? Infinity, now + 7 * 86_400_000);
  return sessionCookie("bp_chat", signSession(`chat:${token.id}`, expires), (expires - now) / 1000);
}

export function requireChat(request: Request) {
  const token = verifyChatSession(readCookie(request, "bp_chat"));
  if (!token) {
    throw new ApiError("UNAUTHORIZED");
  }
  return token;
}
