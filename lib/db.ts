import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config";

const migrations = [
  `
    CREATE TABLE IF NOT EXISTS tokens (
      id TEXT PRIMARY KEY, hash TEXT UNIQUE NOT NULL, label TEXT NOT NULL, scopes TEXT NOT NULL,
      expires_at INTEGER, revoked_at INTEGER, daily_request_limit INTEGER NOT NULL DEFAULT 100,
      budget_usd REAL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, label TEXT NOT NULL, scopes TEXT NOT NULL,
      token_ttl_days INTEGER NOT NULL, expires_at INTEGER NOT NULL, consumed_at INTEGER,
      failed_attempts INTEGER NOT NULL DEFAULT 0, blocked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS usage (
      id INTEGER PRIMARY KEY, token_id TEXT NOT NULL, channel TEXT NOT NULL, input_tokens INTEGER NOT NULL,
      output_tokens INTEGER NOT NULL, cache_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL NOT NULL, ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS requests (
      id INTEGER PRIMARY KEY, token_id TEXT NOT NULL, channel TEXT NOT NULL, ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY, token_id TEXT, channel TEXT NOT NULL, question TEXT NOT NULL,
      answer TEXT, flagged INTEGER NOT NULL DEFAULT 0, ip_hash TEXT, ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY, type TEXT NOT NULL, token_id TEXT, ip_hash TEXT, details TEXT, ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS login_attempts (
      id INTEGER PRIMARY KEY, ip_hash TEXT NOT NULL, kind TEXT NOT NULL, success INTEGER NOT NULL, ts INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meeting_requests (
      id TEXT PRIMARY KEY, token_id TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  `
    ALTER TABLE usage ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE requests ADD COLUMN reserved_usd REAL NOT NULL DEFAULT 0;
    ALTER TABLE messages ADD COLUMN flags TEXT NOT NULL DEFAULT '[]';
    CREATE INDEX requests_token_time ON requests(token_id, ts);
    CREATE INDEX usage_time ON usage(ts);
    CREATE INDEX attempts_ip_time ON login_attempts(kind, ip_hash, ts);
    CREATE INDEX messages_time ON messages(ts);
  `,
  `
    ALTER TABLE invites ADD COLUMN daily_request_limit INTEGER NOT NULL DEFAULT 100;
    ALTER TABLE invites ADD COLUMN budget_usd REAL;
  `,
  `
    -- The stub from the first migration was never written to, so it can be replaced.
    DROP TABLE IF EXISTS meeting_requests;
    CREATE TABLE meeting_requests (
      id TEXT PRIMARY KEY, token_id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
      company TEXT NOT NULL, slot_start INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
      idempotency_key TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
    );
    CREATE UNIQUE INDEX meeting_idempotency ON meeting_requests(token_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    CREATE INDEX meeting_token_status ON meeting_requests(token_id, status);
    CREATE INDEX meeting_slot ON meeting_requests(slot_start);
  `,
];

let database: DatabaseSync | undefined;
let lastCleanup = 0;

export function transaction<T>(connection: DatabaseSync, work: () => T): T {
  connection.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    connection.exec("COMMIT");
    return result;
  } catch (error) {
    connection.exec("ROLLBACK");
    throw error;
  }
}

function openDatabase() {
  const path = config().DB_PATH;
  mkdirSync(dirname(path), { recursive: true });
  const connection = new DatabaseSync(path);
  try {
    connection.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL");
    transaction(connection, () => {
      const row = connection.prepare("PRAGMA user_version").get() as { user_version: number };
      if (row.user_version > migrations.length) {
        throw new Error("Unsupported database version");
      }
      for (let index = row.user_version; index < migrations.length; index++) {
        connection.exec(migrations[index]);
        // SQLite PRAGMAs accept literals only. The version comes from the migration list.
        connection.exec(`PRAGMA user_version=${index + 1}`);
      }
    });
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}

export function db() {
  database ??= openDatabase();
  const now = Date.now();
  if (now - lastCleanup >= 60 * 60_000) {
    database.prepare("DELETE FROM messages WHERE ts < ?").run(now - 30 * 86_400_000);
    lastCleanup = now;
  }
  return database;
}

export function resetDbForTests() {
  database?.close();
  database = undefined;
  lastCleanup = 0;
}
