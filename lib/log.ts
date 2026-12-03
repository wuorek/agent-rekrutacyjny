import { createHmac } from "node:crypto";
import { config } from "./config";
import { db } from "./db";

export function hashIp(ip: string) {
  return createHmac("sha256", config().SESSION_SECRET).update(ip).digest("hex");
}

export function requestIpHash(request: Request) {
  // The trusted reverse proxy appends its peer as the last X-Forwarded-For entry.
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
  return hashIp(ip);
}

export function securityEvent(type: string, ipHash: string, tokenId?: string, details?: string) {
  db().prepare(`
    INSERT INTO security_events (type, token_id, ip_hash, details, ts) VALUES (?, ?, ?, ?, ?)
  `).run(type, tokenId ?? null, ipHash, details ?? null, Date.now());
}

interface RequestLog {
  requestId: string;
  channel: string;
  durationMs: number;
  status: number;
  event: string;
  upstreamStatus?: number;
}

export function logRequest(entry: RequestLog) {
  const level = entry.status >= 500 ? "error" : entry.status >= 400 ? "warn" : "info";
  console[level](JSON.stringify({ level, ...entry }));
}
