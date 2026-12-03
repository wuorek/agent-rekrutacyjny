import type { Scope, Token } from "./auth/tokens";
import { config } from "./config";
import { db, transaction } from "./db";
import { ApiError } from "./errors";

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

type SpendRow = {
  total: number;
  token: number;
};

export function utcDayStart(now = Date.now()) {
  // A UTC day has the same billing boundary for every client, including on DST changes.
  return Math.floor(now / 86_400_000) * 86_400_000;
}

export function usageCost(usage: TokenUsage) {
  const prices = config();
  return (
    usage.input * prices.MODEL_INPUT_USD_PER_MILLION +
    usage.output * prices.MODEL_OUTPUT_USD_PER_MILLION +
    usage.cacheRead * prices.MODEL_CACHE_READ_USD_PER_MILLION +
    usage.cacheWrite * prices.MODEL_CACHE_WRITE_USD_PER_MILLION
  ) / 1_000_000;
}

export function remainingRequests(token: Token) {
  const row = db().prepare(`
    SELECT count(*) AS count FROM requests WHERE token_id=? AND ts>=?
  `).get(token.id, utcDayStart()) as { count: number };
  return Math.max(0, token.dailyRequestLimit - row.count);
}

export function llmPaused() {
  const row = db().prepare("SELECT value FROM settings WHERE key='llm_paused'").get();
  return row?.value === "1";
}

function checkBudget(token: Token, estimate: number, now: number) {
  const spent = db().prepare(`
    SELECT coalesce(sum(cost_usd),0) AS total,
      coalesce(sum(CASE WHEN token_id=? THEN cost_usd END),0) AS token
    FROM usage WHERE ts>=?
  `).get(token.id, utcDayStart(now)) as SpendRow;
  // Include in-flight calls across midnight. Expire orphan reservations after a worker crash.
  const pending = db().prepare(`
    SELECT coalesce(sum(reserved_usd),0) AS total,
      coalesce(sum(CASE WHEN token_id=? THEN reserved_usd END),0) AS token
    FROM requests WHERE reserved_usd>0 AND ts>?
  `).get(token.id, now - 15 * 60_000) as SpendRow;
  if (spent.total + pending.total + estimate > config().DAILY_BUDGET_USD ||
      (token.budgetUsd !== null && spent.token + pending.token + estimate > token.budgetUsd)) {
    throw new ApiError("BUDGET_EXCEEDED");
  }
}

export function checkAndReserve(token: Token, channel: Scope, estimate: number) {
  const connection = db();
  return transaction(connection, () => {
    if (llmPaused()) {
      throw new ApiError("LLM_PAUSED");
    }
    const now = Date.now();
    const minute = connection.prepare("SELECT count(*) AS count FROM requests WHERE token_id=? AND ts>?")
      .get(token.id, now - 60_000) as { count: number };
    if (minute.count >= 10 || remainingRequests(token) === 0) {
      throw new ApiError("RATE_LIMITED", { tokenId: token.id });
    }
    checkBudget(token, estimate, now);
    const insert = connection.prepare(`
      INSERT INTO requests (token_id, channel, ts, reserved_usd) VALUES (?, ?, ?, ?)
    `).run(token.id, channel, now, estimate);
    return insert.lastInsertRowid;
  });
}

export function settleRequest(id: number | bigint, usage?: TokenUsage) {
  const connection = db();
  transaction(connection, () => {
    if (usage) {
      connection.prepare(`
        INSERT INTO usage (token_id, channel, input_tokens, output_tokens, cache_tokens, cache_write_tokens, cost_usd, ts)
        SELECT token_id, channel, ?, ?, ?, ?, ?, ? FROM requests WHERE id=? AND reserved_usd>0
      `).run(usage.input, usage.output, usage.cacheRead, usage.cacheWrite, usageCost(usage), Date.now(), id);
    }
    connection.prepare("UPDATE requests SET reserved_usd=0 WHERE id=?").run(id);
  });
}
