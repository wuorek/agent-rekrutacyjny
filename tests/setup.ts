import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, vi } from "vitest";
import { setLlmClientForTests } from "@/lib/agent/llm";
import { hashPassword } from "@/lib/auth/password";
import { resetCalendarCacheForTests } from "@/lib/calendar";
import { resetConfigForTests } from "@/lib/config";
import { resetDbForTests } from "@/lib/db";
import { setFactsForTests } from "@/lib/facts";
import { facts } from "./fixtures";

const passwordHash = hashPassword("test-only-admin");

beforeEach(() => {
  const values = {
    ANTHROPIC_API_KEY: "unused-test-key",
    ANTHROPIC_MODEL: "fixture",
    SESSION_SECRET: randomBytes(32).toString("hex"),
    ADMIN_PASSWORD_HASH: passwordHash,
    PUBLIC_BASE_URL: "https://example.test",
    DB_PATH: ":memory:",
    DAILY_BUDGET_USD: "2",
    MODEL_INPUT_USD_PER_MILLION: "1",
    MODEL_OUTPUT_USD_PER_MILLION: "3",
    MODEL_CACHE_READ_USD_PER_MILLION: "0.5",
    MODEL_CACHE_WRITE_USD_PER_MILLION: "2",
  };
  for (const [key, value] of Object.entries(values)) {
    vi.stubEnv(key, value);
  }
  resetConfigForTests();
  setFactsForTests(facts);
  setLlmClientForTests({
    answer: async () => { throw new Error("No model fixture configured"); },
  });
});

afterEach(() => {
  resetCalendarCacheForTests();
  resetDbForTests();
  resetConfigForTests();
  setFactsForTests();
  setLlmClientForTests();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
