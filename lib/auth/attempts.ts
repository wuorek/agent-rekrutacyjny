import { db, transaction } from "@/lib/db";
import { ApiError } from "@/lib/errors";

const policies = {
  admin: { limit: 5, failuresOnly: true },
  access: { limit: 10, failuresOnly: false },
  invite: { limit: 5, failuresOnly: true },
} as const;

export function authenticate<T>(
  kind: keyof typeof policies,
  ipHash: string,
  check: () => T | null,
): T {
  const connection = db();
  const { limit, failuresOnly } = policies[kind];
  const result = transaction(connection, () => {
    const now = Date.now();
    const row = connection.prepare(`
      SELECT count(*) AS count FROM login_attempts
      WHERE kind=? AND ip_hash=? AND ts>? AND (?=0 OR success=0)
    `).get(kind, ipHash, now - 15 * 60_000, Number(failuresOnly)) as { count: number };
    if (row.count >= limit) {
      throw new ApiError("RATE_LIMITED");
    }
    const result = check();
    connection.prepare(`
      INSERT INTO login_attempts (kind, ip_hash, ts, success) VALUES (?, ?, ?, ?)
    `).run(kind, ipHash, now, Number(result !== null));
    return result;
  });
  // Commit failed attempts before reporting an authentication failure.
  if (result === null) {
    throw new ApiError("UNAUTHORIZED");
  }
  return result;
}
