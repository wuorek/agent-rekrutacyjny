import { authenticate, verifyAdminSession, verifyPassword } from "./auth";
import { config } from "./config";
import { readCookie } from "./cookies";
import { db } from "./db";
import { ApiError } from "./errors";
import { llmPaused, utcDayStart } from "./limits";
import { requestIpHash } from "./log";
import { listMeetings } from "./meetings";

export function requireOrigin(request: Request) {
  if (request.headers.get("origin") !== new URL(config().PUBLIC_BASE_URL).origin) {
    throw new ApiError("FORBIDDEN");
  }
}

export function requireAdmin(request: Request) {
  if (!verifyAdminSession(readCookie(request, "bp_admin"))) {
    throw new ApiError("UNAUTHORIZED");
  }
  if (!["GET", "HEAD"].includes(request.method)) {
    requireOrigin(request);
  }
}

export function adminLogin(request: Request, password: string) {
  requireOrigin(request);
  authenticate("admin", requestIpHash(request), () =>
    verifyPassword(password, config().ADMIN_PASSWORD_HASH) ? true : null,
  );
}

export function setLlmPaused(paused: boolean) {
  db().prepare(`
    INSERT INTO settings (key, value) VALUES ('llm_paused', ?)
    ON CONFLICT(key) DO UPDATE SET value=excluded.value
  `).run(paused ? "1" : "0");
}

interface AdminTokenRow {
  id: string;
  label: string;
  scopes: string;
  expires_at: number | null;
  revoked_at: number | null;
  daily_request_limit: number;
  requests: number;
}

interface SecurityRow {
  id: number;
  type: string;
  ip_hash: string | null;
  details: string | null;
  ts: number;
}

interface MessageRow {
  id: number;
  channel: string;
  question: string;
  answer: string | null;
  flagged: number;
  flags: string;
  ts: number;
}

export function adminOverview() {
  const connection = db();
  const day = utcDayStart();
  const spend = connection.prepare("SELECT coalesce(sum(cost_usd),0) AS cost FROM usage WHERE ts>=?")
    .get(day) as { cost: number };
  const tokens = connection.prepare(`
    SELECT t.id, t.label, t.scopes, t.expires_at, t.revoked_at, t.daily_request_limit, count(r.id) AS requests
    FROM tokens t LEFT JOIN requests r ON r.token_id=t.id AND r.ts>=?
    GROUP BY t.id ORDER BY t.created_at DESC
  `).all(day) as unknown as AdminTokenRow[];
  const events = connection.prepare(`
    SELECT id, type, ip_hash, details, ts FROM security_events ORDER BY id DESC LIMIT 100
  `).all() as unknown as SecurityRow[];
  const messages = connection.prepare(`
    SELECT id, channel, question, answer, flagged, flags, ts FROM messages WHERE ts>=? ORDER BY id DESC LIMIT 100
  `).all(Date.now() - 30 * 86_400_000) as unknown as MessageRow[];
  // node:sqlite returns null-prototype rows; React cannot pass those to Client Components.
  return structuredClone({
    costUsd: spend.cost,
    budgetUsd: config().DAILY_BUDGET_USD,
    paused: llmPaused(),
    tokens: tokens.map(token => ({ ...token, scopes: JSON.parse(token.scopes) as string[] })),
    events,
    messages,
    meetings: listMeetings(),
  });
}

export type AdminOverview = ReturnType<typeof adminOverview>;
