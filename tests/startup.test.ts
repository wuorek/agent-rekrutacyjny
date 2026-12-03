import { mkdtempSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, vi } from "vitest";
import { config, resetConfigForTests } from "@/lib/config";
import { db, resetDbForTests } from "@/lib/db";

it.each([
  "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL", "SESSION_SECRET", "ADMIN_PASSWORD_HASH", "PUBLIC_BASE_URL",
  "DB_PATH", "MODEL_INPUT_USD_PER_MILLION", "MODEL_OUTPUT_USD_PER_MILLION",
  "MODEL_CACHE_READ_USD_PER_MILLION", "MODEL_CACHE_WRITE_USD_PER_MILLION",
])("rejects missing %s at startup", key => {
  vi.stubEnv(key, "");
  expect(() => config()).toThrow(key);
});

it("uses the default daily budget and ignores blank optional settings", () => {
  vi.stubEnv("DAILY_BUDGET_USD", "");
  vi.stubEnv("NOTIFY_EMAIL", "");
  expect(config().DAILY_BUDGET_USD).toBe(2);
  expect(config().NOTIFY_EMAIL).toBeUndefined();
});

it("upgrades an unversioned requests table without losing history or repeating migrations", () => {
  const dir = mkdtempSync(join(tmpdir(), "recruitment-migrations-"));
  const file = join(dir, "legacy.db");
  try {
    const legacy = new DatabaseSync(file);
    try {
      legacy.exec("CREATE TABLE requests (id INTEGER PRIMARY KEY, token_id TEXT NOT NULL, channel TEXT NOT NULL, ts INTEGER NOT NULL)");
      legacy.prepare("INSERT INTO requests VALUES (?, ?, ?, ?)").run(1, "fixture", "api", Date.now());
    } finally {
      legacy.close();
    }
    vi.stubEnv("DB_PATH", file);
    resetConfigForTests();
    const version = db().prepare("PRAGMA user_version").get()?.user_version;
    expect(Number(version)).toBeGreaterThan(0);
    expect(db().prepare("SELECT * FROM requests").get()).toMatchObject({ token_id: "fixture", reserved_usd: 0 });
    resetDbForTests();
    expect(db().prepare("PRAGMA user_version").get()?.user_version).toBe(version);
  } finally {
    resetDbForTests();
    unlinkSync(file);
    rmdirSync(dir);
  }
});

it("prunes messages older than 30 days when servicing an existing database", () => {
  vi.useFakeTimers();
  const connection = db();
  const insert = connection.prepare("INSERT INTO messages (channel, question, ts) VALUES (?, ?, ?)");
  insert.run("chat", "expired", Date.now() - 31 * 86_400_000);
  insert.run("chat", "recent", Date.now());
  vi.advanceTimersByTime(60 * 60_000);
  const rows = db().prepare("SELECT question FROM messages").all();
  expect(rows).toEqual([{ question: "recent" }]);
});
