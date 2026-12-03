import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Token } from "./auth/tokens";
import { listSlots } from "./calendar";
import { db, transaction } from "./db";
import { ApiError } from "./errors";
import { notifyMeetingRequest, sendMeetingConfirmation, sendMeetingRejection, type MeetingMail } from "./mail";

const maxMeetings = 3;
const maxPendingMeetings = 1;

function line(max: number) {
  return z.string().transform(value => value.replace(/\p{Cc}/gu, " ").trim()).pipe(z.string().min(1).max(max));
}

export const idempotencyKeySchema = z.string().regex(/^[\x21-\x7e]{1,64}$/);

export const meetingSchema = z.object({
  name: line(80),
  email: z.string().trim().max(254).pipe(z.email()),
  company: line(120),
  slotStart: z.iso.datetime({ offset: true }).transform(value => Date.parse(value)),
  note: z.string().transform(value => value.replace(/[^\P{Cc}\n]/gu, " ").trim()).pipe(z.string().max(500)).default(""),
});

export type MeetingInput = z.infer<typeof meetingSchema>;

export type MeetingStatus = "pending" | "confirmed" | "rejected";

export interface MeetingRow {
  id: string;
  token_id: string;
  name: string;
  email: string;
  company: string;
  slot_start: number;
  note: string;
  status: MeetingStatus;
  idempotency_key: string | null;
  created_at: number;
  decided_at: number | null;
}

export function idempotencyKeyFrom(request: Request) {
  const value = request.headers.get("idempotency-key");
  return value === null ? undefined : idempotencyKeySchema.parse(value);
}

export function receipt(row: MeetingRow) {
  return {
    id: row.id,
    status: row.status,
    slotStart: new Date(row.slot_start).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function mailDetails(row: MeetingRow): MeetingMail {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    company: row.company,
    slotStart: row.slot_start,
    note: row.note,
  };
}

function findByKey(tokenId: string, key?: string) {
  if (key === undefined) {
    return undefined;
  }
  return db().prepare("SELECT * FROM meeting_requests WHERE token_id=? AND idempotency_key=?")
    .get(tokenId, key) as MeetingRow | undefined;
}

function checkQuota(tokenId: string) {
  const counts = db().prepare(`
    SELECT count(*) AS total, coalesce(sum(status='pending'), 0) AS pending
    FROM meeting_requests WHERE token_id=?
  `).get(tokenId) as { total: number; pending: number };
  if (counts.pending >= maxPendingMeetings || counts.total >= maxMeetings) {
    throw new ApiError("MEETING_LIMIT", { tokenId });
  }
}

function slotIsTaken(slotStart: number) {
  return db().prepare(`
    SELECT 1 FROM meeting_requests WHERE slot_start=? AND status IN ('pending', 'confirmed')
  `).get(slotStart) !== undefined;
}

// A repeated Idempotency-Key returns the stored request instead of creating another one.
export async function requestMeeting(token: Token, input: MeetingInput, key?: string) {
  const replay = findByKey(token.id, key);
  if (replay) {
    return { meeting: receipt(replay), created: false };
  }
  checkQuota(token.id);
  const offered = await listSlots();
  if (!offered.slots.some(slot => Date.parse(slot.start) === input.slotStart)) {
    throw new ApiError("INVALID_SLOT");
  }

  // The slot list is fetched asynchronously, so repeat the checks while holding the write lock.
  const { row, created } = transaction(db(), () => {
    const existing = findByKey(token.id, key);
    if (existing) {
      return { row: existing, created: false };
    }
    checkQuota(token.id);
    if (slotIsTaken(input.slotStart)) {
      throw new ApiError("INVALID_SLOT");
    }
    const id = randomBytes(16).toString("hex");
    db().prepare(`
      INSERT INTO meeting_requests (id, token_id, name, email, company, slot_start, note, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, token.id, input.name, input.email, input.company, input.slotStart, input.note, key ?? null, Date.now());
    return { row: db().prepare("SELECT * FROM meeting_requests WHERE id=?").get(id) as unknown as MeetingRow, created: true };
  });
  if (created) {
    await notifyMeetingRequest(mailDetails(row));
  }
  return { meeting: receipt(row), created };
}

export type MeetingDecision = "confirm" | "reject";

export async function decideMeeting(id: string, decision: MeetingDecision) {
  const connection = db();
  const status = decision === "confirm" ? "confirmed" : "rejected";
  // Claiming the row first makes concurrent decisions send one e-mail only.
  const claim = connection.prepare("UPDATE meeting_requests SET status=?, decided_at=? WHERE id=? AND status='pending'")
    .run(status, Date.now(), id);
  const row = connection.prepare("SELECT * FROM meeting_requests WHERE id=?").get(id) as MeetingRow | undefined;
  if (!row) {
    throw new ApiError("NOT_FOUND");
  }
  if (Number(claim.changes) === 0) {
    throw new ApiError("CONFLICT");
  }
  try {
    await (decision === "confirm" ? sendMeetingConfirmation : sendMeetingRejection)(mailDetails(row));
  } catch (cause) {
    connection.prepare("UPDATE meeting_requests SET status='pending', decided_at=NULL WHERE id=?").run(id);
    throw new ApiError("UPSTREAM_ERROR", { cause });
  }
  return { id, status };
}

export function listMeetings() {
  return db().prepare(`
    SELECT id, name, email, company, slot_start, note, status, created_at, decided_at
    FROM meeting_requests ORDER BY status='pending' DESC, created_at DESC LIMIT 100
  `).all() as unknown as Omit<MeetingRow, "token_id" | "idempotency_key">[];
}
