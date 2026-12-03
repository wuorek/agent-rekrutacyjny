import { beforeEach, describe, expect, it, vi } from "vitest";
import { createToken, getTokenById } from "@/lib/auth";
import { resetConfigForTests } from "@/lib/config";
import { db } from "@/lib/db";
import { listSlots } from "./calendar";
import { buildIcs, escapeHtml } from "./mail";
import { decideMeeting, meetingSchema, requestMeeting } from "./meetings";

const recruiter = { name: "Anna Nowak", email: "anna@example.test", company: "Example Ltd", note: "Hello" };
const meetingLink = `https://meet.example.test/${"room".repeat(30)}`;

function client() {
  const { id } = createToken({ label: "Meeting fixture", scopes: ["api"] });
  return getTokenById(id, "api")!;
}

async function firstSlots(count = 1) {
  return (await listSlots()).slots.slice(0, count).map(slot => slot.start);
}

function input(slotStart: string, changes: Record<string, unknown> = {}) {
  return meetingSchema.parse({ ...recruiter, slotStart, ...changes });
}

function configureMail() {
  vi.stubEnv("RESEND_API_KEY", "fixture-resend-key");
  vi.stubEnv("NOTIFY_EMAIL", "owner@example.test");
  vi.stubEnv("MAIL_FROM", "Agent <agent@example.test>");
  vi.stubEnv("MEETING_LINK", meetingLink);
  resetConfigForTests();
  return vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "mail" }));
}

function sentMail(fetcher: ReturnType<typeof configureMail>, index: number) {
  const [url, init] = fetcher.mock.calls[index];
  expect(String(url)).toBe("https://api.resend.com/emails");
  expect(init?.headers).toMatchObject({ Authorization: "Bearer fixture-resend-key" });
  return JSON.parse(String(init?.body));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T08:00:00Z"));
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("meeting request validation", () => {
  it("accepts the documented limits and normalises text", () => {
    const parsed = meetingSchema.parse({
      name: `  ${"n".repeat(80)}  `,
      email: " anna@example.test ",
      company: "c".repeat(120),
      note: "line one\nline\u0000 two",
      slotStart: "2027-01-13T10:00:00+01:00",
    });
    expect(parsed.name).toHaveLength(80);
    expect(parsed.email).toBe("anna@example.test");
    expect(parsed.note).toBe("line one\nline  two");
    expect(parsed.slotStart).toBe(Date.parse("2027-01-13T09:00:00Z"));
    expect(meetingSchema.parse({ ...recruiter, note: undefined, slotStart: "2027-01-13T09:00:00Z" }).note).toBe("");
  });

  it.each([
    { name: "n".repeat(81) },
    { company: "c".repeat(121) },
    { note: "x".repeat(501) },
    { email: "x".repeat(250) + "@example.test" },
  ])("rejects text over its limit: %j", changes => {
    expect(() => input("2027-01-13T09:00:00Z", changes)).toThrow();
  });

  it.each([
    { name: " " },
    { email: "not-an-address" },
    { company: "" },
    { slotStart: "tomorrow" },
    { slotStart: "2027-01-13" },
  ])("rejects missing or malformed fields: %j", changes => {
    expect(() => input("2027-01-13T09:00:00Z", changes)).toThrow();
  });
});

describe("requesting a meeting", () => {
  it("stores a pending request for an offered slot and does not offer the slot again", async () => {
    const token = client();
    const [slot] = await firstSlots();
    const { meeting, created } = await requestMeeting(token, input(slot));
    expect(created).toBe(true);
    expect(meeting).toMatchObject({ status: "pending", slotStart: slot });
    expect(db().prepare("SELECT * FROM meeting_requests").get()).toMatchObject({
      token_id: token.id, name: "Anna Nowak", email: "anna@example.test", company: "Example Ltd", status: "pending",
    });
    expect(await firstSlots(8)).not.toContain(slot);
  });

  it("rejects a slot that is not currently offered", async () => {
    const token = client();
    for (const slotStart of ["2027-01-13T09:15:00Z", "2027-01-13T02:00:00Z", "2027-01-16T09:00:00Z", "2027-01-12T09:00:00Z"]) {
      await expect(requestMeeting(token, input(slotStart))).rejects.toMatchObject({ code: "INVALID_SLOT", status: 400 });
    }
    expect(db().prepare("SELECT count(*) AS n FROM meeting_requests").get()?.n).toBe(0);
  });

  it("refuses a slot already held by another token", async () => {
    const [slot] = await firstSlots();
    await requestMeeting(client(), input(slot));
    await expect(requestMeeting(client(), input(slot))).rejects.toMatchObject({ code: "INVALID_SLOT" });
  });

  it("returns the original request for a repeated idempotency key, per token", async () => {
    const token = client();
    const [first, second] = await firstSlots(2);
    const original = await requestMeeting(token, input(first), "retry-1");
    const repeated = await requestMeeting(token, input(second), "retry-1");
    expect(repeated).toEqual({ meeting: original.meeting, created: false });
    expect(db().prepare("SELECT count(*) AS n FROM meeting_requests").get()?.n).toBe(1);
    const other = await requestMeeting(client(), input(second), "retry-1");
    expect(other.created).toBe(true);
    expect(other.meeting.id).not.toBe(original.meeting.id);
  });

  it("allows one pending and three requests in total per token", async () => {
    const token = client();
    const slots = await firstSlots(5);
    const decide = async (id: string) => decideMeeting(id, "reject");
    const first = await requestMeeting(token, input(slots[0]));
    await expect(requestMeeting(token, input(slots[1]))).rejects.toMatchObject({ code: "MEETING_LIMIT", status: 429 });
    await decide(first.meeting.id);
    const second = await requestMeeting(token, input(slots[1]));
    await decide(second.meeting.id);
    const third = await requestMeeting(token, input(slots[2]));
    await decide(third.meeting.id);
    await expect(requestMeeting(token, input(slots[3]))).rejects.toMatchObject({ code: "MEETING_LIMIT" });
    await expect(requestMeeting(client(), input(slots[3]))).resolves.toMatchObject({ created: true });
  });
});

describe("meeting e-mail", () => {
  it("sends Bartosz an escaped notification with a link only to the admin panel", async () => {
    const fetcher = configureMail();
    const token = client();
    const [slot] = await firstSlots();
    await requestMeeting(token, input(slot, {
      name: "<script>alert(1)</script>",
      company: "A&B \"Co\"",
      note: "<img src=x onerror=alert(1)> https://evil.example/phish",
    }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    const mail = sentMail(fetcher, 0);
    expect(mail).toMatchObject({ from: "Agent <agent@example.test>", to: ["owner@example.test"], reply_to: "anna@example.test" });
    expect(mail.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(mail.html).toContain("A&amp;B &quot;Co&quot;");
    expect(mail.html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<img");
    expect(mail.html.match(/href=/g)).toHaveLength(1);
    expect(mail.html).toContain('href="https://example.test/admin"');
  });

  it("keeps the request when the notification cannot be sent", async () => {
    const fetcher = configureMail();
    fetcher.mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [slot] = await firstSlots();
    await expect(requestMeeting(client(), input(slot))).resolves.toMatchObject({ created: true });
    expect(db().prepare("SELECT count(*) AS n FROM meeting_requests").get()?.n).toBe(1);
  });

  it("only logs when Resend is not configured", async () => {
    vi.stubEnv("NOTIFY_EMAIL", "owner@example.test");
    resetConfigForTests();
    const fetcher = vi.spyOn(globalThis, "fetch");
    const [slot] = await firstSlots();
    await requestMeeting(client(), input(slot));
    expect(fetcher).not.toHaveBeenCalled();
    expect(console.info).toHaveBeenCalledWith(expect.stringContaining("mail_not_configured"));
  });

  it("confirms by e-mailing the recruiter an invitation and copying Bartosz", async () => {
    const fetcher = configureMail();
    const [slot] = await firstSlots();
    const { meeting } = await requestMeeting(client(), input(slot));
    fetcher.mockClear();
    await expect(decideMeeting(meeting.id, "confirm")).resolves.toEqual({ id: meeting.id, status: "confirmed" });
    const mail = sentMail(fetcher, 0);
    expect(mail).toMatchObject({ to: ["anna@example.test"], cc: ["owner@example.test"] });
    expect(mail.html).toContain(escapeHtml(meetingLink));
    const [attachment] = mail.attachments;
    expect(attachment).toMatchObject({ filename: "rozmowa.ics", content_type: expect.stringContaining("text/calendar") });
    const ics = Buffer.from(attachment.content, "base64").toString("utf8");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain(`UID:${meeting.id}@example.test`);
    expect(ics).toContain("DTSTART:20270113T090000Z");
    expect(ics).toContain("DTEND:20270113T093000Z");
    expect(ics).toContain("SUMMARY:Rozmowa z Bartoszem Paszkowskim");
    expect(ics.replace(/\r\n /g, "")).toContain(`LOCATION:${meetingLink}`);
    expect(db().prepare("SELECT status, decided_at FROM meeting_requests").get()).toMatchObject({ status: "confirmed", decided_at: Date.now() });
    await expect(decideMeeting(meeting.id, "confirm")).rejects.toMatchObject({ code: "CONFLICT", status: 409 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("sends a polite rejection without an invitation", async () => {
    const fetcher = configureMail();
    const [slot] = await firstSlots();
    const { meeting } = await requestMeeting(client(), input(slot));
    fetcher.mockClear();
    await decideMeeting(meeting.id, "reject");
    const mail = sentMail(fetcher, 0);
    expect(mail.to).toEqual(["anna@example.test"]);
    expect(mail.attachments).toBeUndefined();
    expect(db().prepare("SELECT status FROM meeting_requests").get()).toMatchObject({ status: "rejected" });
  });

  it("returns the request to pending when the confirmation cannot be sent", async () => {
    const fetcher = configureMail();
    const [slot] = await firstSlots();
    const { meeting } = await requestMeeting(client(), input(slot));
    fetcher.mockResolvedValue(new Response("{}", { status: 500 }));
    await expect(decideMeeting(meeting.id, "confirm")).rejects.toMatchObject({ code: "UPSTREAM_ERROR" });
    expect(db().prepare("SELECT status, decided_at FROM meeting_requests").get()).toMatchObject({ status: "pending", decided_at: null });
  });

  it("reports an unknown request", async () => {
    await expect(decideMeeting("f".repeat(32), "confirm")).rejects.toMatchObject({ code: "NOT_FOUND", status: 404 });
  });
});

describe("calendar invitation", () => {
  it("uses UTC times, CRLF line endings and folds lines to 75 octets", () => {
    configureMail();
    const ics = buildIcs({ id: "abc", slotStart: Date.parse("2027-07-14T08:00:00Z") }, Date.parse("2027-07-01T12:00:00Z"));
    expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("DTSTAMP:20270701T120000Z");
    expect(ics).toContain("DTSTART:20270714T080000Z");
    expect(ics).toContain(`URL:${meetingLink.slice(0, 71)}\r\n `);
    for (const line of ics.split("\r\n")) {
      expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    }
  });

  it("omits the location when no meeting link is configured", () => {
    expect(buildIcs({ id: "abc", slotStart: 0 })).not.toMatch(/LOCATION|URL:/);
  });
});
