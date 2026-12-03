import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { config } from "@/lib/config";
import { db } from "@/lib/db";
import { authenticate } from "./attempts";
import { hashPassword, verifyPassword } from "./password";
import { createToken, scopes, type Scope } from "./tokens";

interface InviteRow {
  label: string;
  scopes: string;
  password_hash: string;
  failed_attempts: number;
  token_ttl_days: number;
  daily_request_limit: number;
  budget_usd: number | null;
}

export const inviteSchema = z.object({
  label: z.string().trim().min(1).max(100),
  scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  tokenTtlDays: z.number().int().min(1).max(365),
  dailyRequestLimit: z.number().int().min(1).max(10_000).optional(),
  budgetUsd: z.number().positive().nullable().optional(),
  linkTtlDays: z.number().int().min(1).max(30).optional(),
});

export function createInvite(input: z.infer<typeof inviteSchema>) {
  const id = randomUUID();
  const password = randomBytes(18).toString("base64url");
  db().prepare(`
    INSERT INTO invites (id, password_hash, label, scopes, token_ttl_days, expires_at, daily_request_limit, budget_usd)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, hashPassword(password), input.label, JSON.stringify(input.scopes),
    input.tokenTtlDays, Date.now() + (input.linkTtlDays ?? 7) * 86_400_000,
    input.dailyRequestLimit ?? 100, input.budgetUsd ?? null);
  return { id, url: new URL(`/dostep/${id}`, config().PUBLIC_BASE_URL).href, password };
}

export function redeemInvite(id: string, password: string, ipHash: string) {
  return authenticate("invite", ipHash, () => {
    const connection = db();
    const now = Date.now();
    const row = connection.prepare(`
      SELECT label, scopes, password_hash, failed_attempts, token_ttl_days, daily_request_limit, budget_usd
      FROM invites
      WHERE id=? AND consumed_at IS NULL AND blocked_at IS NULL AND expires_at>?
    `).get(id, now) as InviteRow | undefined;
    if (!row) {
      return null;
    }
    if (!verifyPassword(password, row.password_hash)) {
      const failures = row.failed_attempts + 1;
      connection.prepare("UPDATE invites SET failed_attempts=?, blocked_at=? WHERE id=?")
        .run(failures, failures >= 5 ? now : null, id);
      return null;
    }
    const granted = JSON.parse(row.scopes) as Scope[];
    const { token } = createToken({
      label: row.label,
      scopes: granted,
      dailyRequestLimit: row.daily_request_limit,
      budgetUsd: row.budget_usd,
      expiresAt: now + row.token_ttl_days * 86_400_000,
    });
    connection.prepare("UPDATE invites SET consumed_at=? WHERE id=?").run(now, id);
    return { token, scopes: granted };
  });
}
