/// <reference types="vite/client" />
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as decide } from "@/app/api/admin/meetings/[id]/route";
import { POST as chatRequest } from "@/app/api/chat/meeting/request/route";
import { GET as chatSlots } from "@/app/api/chat/meeting/slots/route";
import { POST as meetingRequest } from "@/app/api/v1/meeting/request/route";
import { GET as meetingSlots } from "@/app/api/v1/meeting/slots/route";
import { adminOverview } from "@/lib/admin";
import { createToken, signSession } from "@/lib/auth";
import { resetConfigForTests } from "@/lib/config";
import { db } from "@/lib/db";
import { request } from "./fixtures";

const recruiter = { name: "Anna Nowak", email: "anna@example.test", company: "Example Ltd", note: "Hello" };

function apiHeaders(scopes: ("api" | "chat")[] = ["api"]) {
  return { authorization: `Bearer ${createToken({ label: "fixture", scopes }).token}` };
}

async function offeredSlots(headers: HeadersInit) {
  const response = await meetingSlots(request("/api/v1/meeting/slots", "GET", undefined, headers));
  return ((await response.json()).slots as { start: string }[]).map(slot => slot.start);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T08:00:00Z"));
  vi.spyOn(console, "info").mockImplementation(() => {});
});

describe("REST meeting endpoints", () => {
  it("require a Bearer token with the api scope and advertise the scheme", async () => {
    const chat = apiHeaders(["chat"]);
    for (const headers of [{}, chat]) {
      const slots = await meetingSlots(request("/api/v1/meeting/slots", "GET", undefined, headers));
      const submit = await meetingRequest(request("/api/v1/meeting/request", "POST", {}, headers));
      for (const response of [slots, submit]) {
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toBe("Bearer");
      }
    }
  });

  it("lists slots without calling the model", async () => {
    const headers = apiHeaders();
    const response = await meetingSlots(request("/api/v1/meeting/slots", "GET", undefined, headers));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ verified: false, timeZone: "Europe/Warsaw" });
    expect(await offeredSlots(headers)).toHaveLength(8);
    expect(db().prepare("SELECT count(*) AS n FROM requests").get()?.n).toBe(0);
  });

  it("creates a request once and returns the same one for a repeated Idempotency-Key", async () => {
    const headers = apiHeaders();
    const [slot] = await offeredSlots(headers);
    const send = () => meetingRequest(request("/api/v1/meeting/request", "POST", { ...recruiter, slotStart: slot }, {
      ...headers, "idempotency-key": "retry-1",
    }));
    const created = await send();
    expect(created.status).toBe(201);
    const receipt = await created.json();
    expect(receipt).toMatchObject({ status: "pending", slotStart: slot });
    const repeated = await send();
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual(receipt);
    expect(db().prepare("SELECT count(*) AS n FROM meeting_requests").get()?.n).toBe(1);
    expect(db().prepare("SELECT count(*) AS n FROM requests").get()?.n).toBe(0);
  });

  it("maps invalid input, unavailable slots and quota to documented errors", async () => {
    const headers = apiHeaders();
    const [first, second] = await offeredSlots(headers);
    const send = (payload: unknown, extra: HeadersInit = {}) =>
      meetingRequest(request("/api/v1/meeting/request", "POST", payload, { ...headers, ...extra }));
    const code = async (response: Response) => (await response.json()).error.code;

    expect(await code(await send({ ...recruiter, slotStart: "2027-01-13T09:15:00Z" }))).toBe("INVALID_SLOT");
    expect(await code(await send({ ...recruiter, email: "nope", slotStart: first }))).toBe("INVALID_REQUEST");
    expect(await code(await send({ ...recruiter, name: "n".repeat(81), slotStart: first }))).toBe("INPUT_TOO_LONG");
    expect(await code(await send({ ...recruiter, slotStart: first }, { "idempotency-key": "has space" }))).toBe("INVALID_REQUEST");

    expect((await send({ ...recruiter, slotStart: first })).status).toBe(201);
    const limited = await send({ ...recruiter, slotStart: second });
    expect(limited.status).toBe(429);
    expect(await code(limited)).toBe("MEETING_LIMIT");
  });
});

describe("chat meeting endpoints", () => {
  function chatSession() {
    const { id } = createToken({ label: "chat", scopes: ["chat"] });
    return { cookie: `bp_chat=${signSession(`chat:${id}`, Date.now() + 60_000)}` };
  }

  it("require a chat session and, for submissions, the site origin", async () => {
    expect((await chatSlots(request("/api/chat/meeting/slots"))).status).toBe(401);
    expect((await chatRequest(request("/api/chat/meeting/request", "POST", {}))).status).toBe(401);
    const session = chatSession();
    const crossSite = await chatRequest(request("/api/chat/meeting/request", "POST", {}, { ...session, origin: "https://other.test" }));
    expect(crossSite.status).toBe(403);
  });

  it("share the REST logic, including idempotency", async () => {
    const session = chatSession();
    const slots = (await (await chatSlots(request("/api/chat/meeting/slots", "GET", undefined, session))).json()).slots;
    const send = () => chatRequest(request("/api/chat/meeting/request", "POST", {
      ...recruiter, slotStart: slots[0].start, idempotencyKey: "form-1",
    }, session));
    expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(200);
    expect(db().prepare("SELECT count(*) AS n FROM meeting_requests").get()?.n).toBe(1);
  });
});

describe("admin meetings", () => {
  const admin = () => ({ cookie: `bp_admin=${signSession("admin", Date.now() + 60_000)}` });
  const context = (id: string) => ({ params: Promise.resolve({ id }) });

  async function pendingMeeting() {
    const headers = apiHeaders();
    const [slotStart] = await offeredSlots(headers);
    const response = await meetingRequest(request("/api/v1/meeting/request", "POST", { ...recruiter, slotStart }, headers));
    return (await response.json()).id as string;
  }

  it("requires an admin session before reading the identifier or body", async () => {
    const id = await pendingMeeting();
    const response = await decide(request(`/api/admin/meetings/${id}`, "POST", { action: "confirm" }), context(id));
    expect(response.status).toBe(401);
    expect(db().prepare("SELECT status FROM meeting_requests").get()?.status).toBe("pending");
  });

  it("lists pending requests first in the overview", async () => {
    const first = await pendingMeeting();
    const second = createToken({ label: "second", scopes: ["api"] });
    const [slotStart] = (await offeredSlots({ authorization: `Bearer ${second.token}` }));
    const response = await meetingRequest(request("/api/v1/meeting/request", "POST", { ...recruiter, slotStart }, { authorization: `Bearer ${second.token}` }));
    const secondId = (await response.json()).id as string;
    await decide(request(`/api/admin/meetings/${first}`, "POST", { action: "reject" }, admin()), context(first));
    expect(adminOverview().meetings.map(meeting => [meeting.id, meeting.status])).toEqual([
      [secondId, "pending"], [first, "rejected"],
    ]);
  });

  it("confirms with an invitation e-mail and validates the identifier and action", async () => {
    vi.stubEnv("RESEND_API_KEY", "fixture-resend-key");
    vi.stubEnv("NOTIFY_EMAIL", "owner@example.test");
    resetConfigForTests();
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ id: "mail" }));
    const id = await pendingMeeting();
    fetcher.mockClear();

    const send = (target: string, payload: unknown) =>
      decide(request(`/api/admin/meetings/${target}`, "POST", payload, admin()), context(target));
    expect((await send("not-an-id", { action: "confirm" })).status).toBe(400);
    expect((await send(id, { action: "delete" })).status).toBe(400);
    expect((await send("f".repeat(32), { action: "confirm" })).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();

    const confirmed = await send(id, { action: "confirm" });
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toEqual({ ok: true, id, status: "confirmed" });
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).attachments).toHaveLength(1);
    expect((await send(id, { action: "reject" })).status).toBe(409);
  });
});
