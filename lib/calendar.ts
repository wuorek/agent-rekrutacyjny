import { createSign } from "node:crypto";
import { z } from "zod";
import { config } from "./config";
import { db } from "./db";
import { meetingZone } from "./zone";

export const slotMinutes = 30;

const firstHour = 10;
const lastHour = 17;
const workingDays = 10;
const maxSlots = 8;
const minimumNoticeMs = 24 * 3_600_000;
const cacheMs = 5 * 60_000;
const timeoutMs = 5_000;
const lookaheadMs = 17 * 86_400_000;
const tokenUrl = "https://oauth2.googleapis.com/token";
const freeBusyUrl = "https://www.googleapis.com/calendar/v3/freeBusy";
const calendarScope = "https://www.googleapis.com/auth/calendar.freebusy";

export interface Slot {
  start: string;
  end: string;
}

export interface SlotList {
  // False when Google could not confirm availability, so the slots come from working hours only.
  verified: boolean;
  timeZone: string;
  slots: Slot[];
}

interface Interval {
  start: number;
  end: number;
}

const serviceAccountSchema = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});

export type ServiceAccount = z.infer<typeof serviceAccountSchema>;

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive(),
});

const freeBusyResponse = z.object({
  calendars: z.record(z.string(), z.object({
    busy: z.array(z.object({ start: z.string(), end: z.string() })).default([]),
    errors: z.array(z.unknown()).optional(),
  })),
});

export function parseServiceAccount(encoded: string): ServiceAccount {
  return serviceAccountSchema.parse(JSON.parse(Buffer.from(encoded, "base64").toString("utf8")));
}

function encodeJson(value: unknown) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function createServiceAccountJwt(account: ServiceAccount, now: number) {
  const issuedAt = Math.floor(now / 1000);
  const header = encodeJson({ alg: "RS256", typ: "JWT" });
  const claims = encodeJson({
    iss: account.client_email,
    scope: calendarScope,
    aud: tokenUrl,
    iat: issuedAt,
    exp: issuedAt + 3600,
  });
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(account.private_key);
  return `${header}.${claims}.${signature.toString("base64url")}`;
}

let accessToken: { value: string; expiresAt: number } | undefined;
let busyCache: { busy: Interval[]; expiresAt: number } | undefined;

export function resetCalendarCacheForTests() {
  accessToken = undefined;
  busyCache = undefined;
}

async function googleAccessToken(account: ServiceAccount, now: number) {
  if (accessToken && accessToken.expiresAt > now + 60_000) {
    return accessToken.value;
  }
  const response = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: createServiceAccountJwt(account, now),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Google token request returned ${response.status}`);
  }
  const data = tokenResponse.parse(await response.json());
  accessToken = { value: data.access_token, expiresAt: now + data.expires_in * 1000 };
  return accessToken.value;
}

async function googleBusyIntervals(encodedAccount: string, calendarId: string, now: number) {
  if (busyCache && busyCache.expiresAt > now) {
    return busyCache.busy;
  }
  const token = await googleAccessToken(parseServiceAccount(encodedAccount), now);
  const response = await fetch(freeBusyUrl, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      timeMin: new Date(now).toISOString(),
      timeMax: new Date(now + lookaheadMs).toISOString(),
      items: [{ id: calendarId }],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`Google freeBusy returned ${response.status}`);
  }
  const calendar = freeBusyResponse.parse(await response.json()).calendars[calendarId];
  if (!calendar || calendar.errors?.length) {
    throw new Error("Google freeBusy did not return the calendar");
  }
  const busy = calendar.busy.map(({ start, end }) => ({ start: Date.parse(start), end: Date.parse(end) }));
  if (busy.some(interval => Number.isNaN(interval.start) || Number.isNaN(interval.end))) {
    throw new Error("Google freeBusy returned an invalid interval");
  }
  busyCache = { busy, expiresAt: now + cacheMs };
  return busy;
}

const zoneFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: meetingZone,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

function zoneParts(time: number) {
  const parts = Object.fromEntries(zoneFormat.formatToParts(time).map(part => [part.type, Number(part.value)]));
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute, second: parts.second };
}

function zoneOffset(time: number) {
  const { year, month, day, hour, minute, second } = zoneParts(time);
  return Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(time / 1000) * 1000;
}

// Converts a wall-clock time in Europe/Warsaw to a UTC timestamp. The second pass handles DST shifts.
export function warsawTime(year: number, month: number, day: number, hour: number, minute: number) {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const approximate = wall - zoneOffset(wall);
  return wall - zoneOffset(approximate);
}

function overlaps(slot: Interval, intervals: Interval[]) {
  return intervals.some(interval => slot.start < interval.end && slot.end > interval.start);
}

function reservedIntervals(from: number) {
  const rows = db().prepare(`
    SELECT slot_start FROM meeting_requests WHERE status IN ('pending', 'confirmed') AND slot_start>=?
  `).all(from - slotMinutes * 60_000) as { slot_start: number }[];
  return rows.map(row => ({ start: row.slot_start, end: row.slot_start + slotMinutes * 60_000 }));
}

function workingDaySlots(earliest: number, blocked: Interval[]) {
  const first = zoneParts(earliest);
  const days: Interval[][] = [];
  for (let offset = 0; days.length < workingDays; offset++) {
    const date = new Date(Date.UTC(first.year, first.month - 1, first.day + offset));
    const weekday = date.getUTCDay();
    if (weekday === 0 || weekday === 6) {
      continue;
    }
    const slots: Interval[] = [];
    for (let minutes = firstHour * 60; minutes + slotMinutes <= lastHour * 60; minutes += slotMinutes) {
      const start = warsawTime(
        date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), Math.floor(minutes / 60), minutes % 60,
      );
      const slot = { start, end: start + slotMinutes * 60_000 };
      if (start >= earliest && !overlaps(slot, blocked)) {
        slots.push(slot);
      }
    }
    days.push(slots);
  }
  return days;
}

// Takes the first free slot of every day, then the second, so the offer covers different days.
function spreadAcrossDays(days: Interval[][]) {
  const chosen: Interval[] = [];
  for (let round = 0; chosen.length < maxSlots && days.some(day => day.length > round); round++) {
    for (const day of days) {
      if (round < day.length && chosen.length < maxSlots) {
        chosen.push(day[round]);
      }
    }
  }
  return chosen.sort((a, b) => a.start - b.start);
}

async function externalBusyIntervals(now: number) {
  const { GOOGLE_SA_JSON_B64: account, GOOGLE_CALENDAR_ID: calendarId } = config();
  if (!account || !calendarId) {
    return null;
  }
  try {
    return await googleBusyIntervals(account, calendarId, now);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown";
    console.warn(JSON.stringify({ level: "warn", event: "calendar_unavailable", reason }));
    return null;
  }
}

export async function listSlots(): Promise<SlotList> {
  const now = Date.now();
  const earliest = now + minimumNoticeMs;
  const busy = await externalBusyIntervals(now);
  const blocked = [...(busy ?? []), ...reservedIntervals(earliest)];
  const slots = spreadAcrossDays(workingDaySlots(earliest, blocked)).map(slot => ({
    start: new Date(slot.start).toISOString(),
    end: new Date(slot.end).toISOString(),
  }));
  return { verified: busy !== null, timeZone: meetingZone, slots };
}
