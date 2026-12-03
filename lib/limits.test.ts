import { expect, it, vi } from "vitest";
import { setLlmPaused } from "./admin";
import { createToken, getTokenById, type Token } from "./auth";
import { db } from "./db";
import { checkAndReserve, remainingRequests, settleRequest, usageCost } from "./limits";
import { usage } from "@/tests/fixtures";

function issue(options: Partial<Token> = {}) {
  const { id } = createToken({ label: "Limit test", scopes: ["api"], ...options });
  return getTokenById(id, "api")!;
}

it("admits ten calls per rolling minute, including unfinished calls", () => {
  vi.useFakeTimers();
  const token = issue();
  for (let i = 0; i < 10; i++) {
    checkAndReserve(token, "api", 0.001);
  }
  expect(() => checkAndReserve(token, "api", 0.001)).toThrowError(expect.objectContaining({ status: 429 }));
  vi.advanceTimersByTime(60_001);
  checkAndReserve(token, "api", 0.001);
  expect(remainingRequests(token)).toBe(89);
});

it("resets the token-specific daily limit at midnight UTC", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-03-29T23:59:58Z"));
  const token = issue({ dailyRequestLimit: 1 });
  checkAndReserve(token, "api", 0.01);
  expect(() => checkAndReserve(token, "api", 0.01)).toThrowError(expect.objectContaining({ status: 429 }));
  vi.advanceTimersByTime(2000);
  expect(remainingRequests(token)).toBe(1);
});

it("reserves token budget and replaces the estimate with actual usage exactly once", () => {
  const token = issue({ budgetUsd: 0.2 });
  const reservation = checkAndReserve(token, "api", 0.19);
  expect(() => checkAndReserve(token, "api", 0.02)).toThrowError(expect.objectContaining({ status: 402 }));
  settleRequest(reservation, usage);
  settleRequest(reservation, usage);
  const rows = db().prepare("SELECT * FROM usage").all();
  expect(rows).toHaveLength(1);
  expect(usageCost(usage)).toBeCloseTo(0.000165, 8);
  expect(rows[0]).toMatchObject({ cache_tokens: 30, cache_write_tokens: 40, cost_usd: usageCost(usage) });
  expect(() => checkAndReserve(token, "api", 0.2)).toThrowError(expect.objectContaining({ status: 402 }));
  checkAndReserve(token, "api", 0.19);
});

it("shares the global budget across tokens, including pending calls", () => {
  const first = issue();
  const second = issue();
  const reservation = checkAndReserve(first, "api", 1.8);
  expect(() => checkAndReserve(second, "api", 0.3)).toThrowError(expect.objectContaining({ status: 402 }));
  settleRequest(reservation, { ...usage, input: 1_800_000 });
  expect(() => checkAndReserve(second, "api", 0.3)).toThrowError(expect.objectContaining({ status: 402 }));
});

it("rejects paused calls before counting them", () => {
  const token = issue();
  setLlmPaused(true);
  expect(() => checkAndReserve(token, "api", 1)).toThrowError(expect.objectContaining({ code: "LLM_PAUSED" }));
  expect(remainingRequests(token)).toBe(token.dailyRequestLimit);
});
