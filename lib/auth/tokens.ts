import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";

export const scopes = ["chat", "api", "mcp", "a2a"] as const;
export type Scope = (typeof scopes)[number];

export interface Token {
  id: string;
  label: string;
  scopes: Scope[];
  expiresAt: number | null;
  dailyRequestLimit: number;
  budgetUsd: number | null;
}

interface TokenRow {
  id: string;
  label: string;
  hash: string;
  scopes: string;
  expires_at: number | null;
  revoked_at: number | null;
  daily_request_limit: number;
  budget_usd: number | null;
}

export function tokenHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

type NewToken = Pick<Token, "label" | "scopes"> & Partial<Pick<Token, "expiresAt" | "dailyRequestLimit" | "budgetUsd">>;

export function createToken(input: NewToken) {
  const token = `bp_${randomBytes(32).toString("base64url")}`;
  const id = randomBytes(16).toString("hex");
  // Only the recipient retains the bearer credential. A database copy cannot grant access.
  db().prepare(`
    INSERT INTO tokens (id, hash, label, scopes, expires_at, daily_request_limit, budget_usd, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, tokenHash(token), input.label, JSON.stringify(input.scopes), input.expiresAt ?? null,
    input.dailyRequestLimit ?? 100, input.budgetUsd ?? null, Date.now());
  return { id, token };
}

function activeToken(row: TokenRow | undefined, scope: Scope): Token | null {
  if (!row || row.revoked_at !== null) {
    return null;
  }
  if (row.expires_at !== null && row.expires_at <= Date.now()) {
    return null;
  }
  const granted = JSON.parse(row.scopes) as Scope[];
  if (!granted.includes(scope)) {
    return null;
  }
  return {
    id: row.id,
    label: row.label,
    scopes: granted,
    expiresAt: row.expires_at,
    dailyRequestLimit: row.daily_request_limit,
    budgetUsd: row.budget_usd,
  };
}

export function getTokenById(id: string, scope: Scope) {
  const row = db().prepare("SELECT * FROM tokens WHERE id=?").get(id) as TokenRow | undefined;
  return activeToken(row, scope);
}

export function verifyToken(value: string, scope: Scope) {
  if (!/^bp_[A-Za-z0-9_-]{43}$/.test(value)) {
    return null;
  }
  const hash = tokenHash(value);
  const row = db().prepare("SELECT * FROM tokens WHERE hash=?").get(hash) as TokenRow | undefined;
  if (!row || !timingSafeEqual(Buffer.from(row.hash), Buffer.from(hash))) {
    return null;
  }
  return activeToken(row, scope);
}

export function requireBearer(request: Request, scope: Scope) {
  const credential = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  const token = credential && verifyToken(credential, scope);
  if (!token) {
    throw new ApiError("UNAUTHORIZED");
  }
  return token;
}

export function revokeToken(id: string) {
  db().prepare("UPDATE tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL").run(Date.now(), id);
}
