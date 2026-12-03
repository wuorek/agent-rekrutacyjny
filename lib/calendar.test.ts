import { createVerify, generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfigForTests } from "@/lib/config";
import { db } from "@/lib/db";
import { createServiceAccountJwt, listSlots, parseServiceAccount, warsawTime } from "./calendar";

const calendarId = "calendar@example.test";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
  client_email: "agent@project.iam.example.test",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};

interface Busy {
  start: string;
  end: string;
}

function configureGoogle() {
  vi.stubEnv("GOOGLE_SA_JSON_B64", Buffer.from(JSON.stringify(account)).toString("base64"));
  vi.stubEnv("GOOGLE_CALENDAR_ID", calendarId);
  resetConfigForTests();
}

function mockGoogle(busy: Busy[] = []) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({ access_token: "fixture-access-token", expires_in: 3600 });
    }
    if (url === "https://www.googleapis.com/calendar/v3/freeBusy") {
      return Response.json({ calendars: { [calendarId]: { busy } } });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
}

function insertMeeting(slotStart: string, status: string) {
  db().prepare(`
    INSERT INTO meeting_requests (id, token_id, name, email, company, slot_start, status, created_at)
    VALUES (?, 'token', 'Name', 'a@example.test', 'Company', ?, ?, ?)
  `).run(`${status}-${slotStart}`, Date.parse(slotStart), status, Date.now());
}

function startsAt(slots: { start: string }[]) {
  return slots.map(slot => slot.start);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-12T08:00:00Z"));
});

describe("Warsaw time", () => {
  it.each([
    [[2027, 1, 13, 10, 0], "2027-01-13T09:00:00.000Z"],
    [[2027, 7, 14, 10, 0], "2027-07-14T08:00:00.000Z"],
    [[2027, 3, 26, 10, 0], "2027-03-26T09:00:00.000Z"],
    [[2027, 3, 29, 10, 0], "2027-03-29T08:00:00.000Z"],
    [[2027, 10, 29, 16, 30], "2027-10-29T14:30:00.000Z"],
    [[2027, 11, 1, 16, 30], "2027-11-01T15:30:00.000Z"],
  ] as const)("converts %j to UTC", ([year, month, day, hour, minute], expected) => {
    expect(new Date(warsawTime(year, month, day, hour, minute)).toISOString()).toBe(expected);
  });
});

describe("meeting slots without Google", () => {
  it("offers eight working-hour slots on different days and marks them unverified", async () => {
    const fetcher = vi.spyOn(globalThis, "fetch");
    const offer = await listSlots();
    expect(offer).toMatchObject({ verified: false, timeZone: "Europe/Warsaw" });
    expect(offer.slots).toHaveLength(8);
    expect(offer.slots[0]).toEqual({ start: "2027-01-13T09:00:00.000Z", end: "2027-01-13T09:30:00.000Z" });
    const days = offer.slots.map(slot => slot.start.slice(0, 10));
    expect(new Set(days).size).toBe(8);
    expect(days).not.toContain("2027-01-16");
    expect(days).not.toContain("2027-01-17");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("keeps slots between 10:00 and 17:00 Warsaw time across the spring DST change", async () => {
    vi.setSystemTime(new Date("2027-03-23T08:00:00Z"));
    const slots = (await listSlots()).slots;
    expect(startsAt(slots).slice(0, 4)).toEqual([
      "2027-03-24T09:00:00.000Z", "2027-03-25T09:00:00.000Z", "2027-03-26T09:00:00.000Z", "2027-03-29T08:00:00.000Z",
    ]);
  });

  it("keeps slots between 10:00 and 17:00 Warsaw time across the autumn DST change", async () => {
    vi.setSystemTime(new Date("2027-10-26T08:00:00Z"));
    const slots = (await listSlots()).slots;
    expect(startsAt(slots).slice(2, 4)).toEqual(["2027-10-29T08:00:00.000Z", "2027-11-01T09:00:00.000Z"]);
  });

  it("starts at least 24 hours from now", async () => {
    vi.setSystemTime(new Date("2027-01-12T12:10:00Z"));
    const slots = (await listSlots()).slots;
    expect(slots[0].start).toBe("2027-01-13T12:30:00.000Z");
    expect(slots.every(slot => Date.parse(slot.start) >= Date.now() + 24 * 3_600_000)).toBe(true);
  });

  it("omits slots held by pending or confirmed requests but not rejected ones", async () => {
    insertMeeting("2027-01-13T09:00:00.000Z", "pending");
    insertMeeting("2027-01-14T09:00:00.000Z", "confirmed");
    insertMeeting("2027-01-15T09:00:00.000Z", "rejected");
    const starts = startsAt((await listSlots()).slots);
    expect(starts).toContain("2027-01-13T09:30:00.000Z");
    expect(starts).toContain("2027-01-14T09:30:00.000Z");
    expect(starts).toContain("2027-01-15T09:00:00.000Z");
    expect(starts).not.toContain("2027-01-13T09:00:00.000Z");
    expect(starts).not.toContain("2027-01-14T09:00:00.000Z");
  });
});

describe("meeting slots with Google Calendar", () => {
  beforeEach(configureGoogle);

  it("excludes busy intervals, reports verified slots and caches the result for five minutes", async () => {
    const fetcher = mockGoogle([{ start: "2027-01-13T08:45:00Z", end: "2027-01-13T10:15:00Z" }]);
    const offer = await listSlots();
    expect(offer.verified).toBe(true);
    expect(offer.slots[0].start).toBe("2027-01-13T10:30:00.000Z");
    const freeBusy = fetcher.mock.calls.find(([url]) => String(url).endsWith("/freeBusy"));
    expect(freeBusy?.[1]?.headers).toMatchObject({ Authorization: "Bearer fixture-access-token" });
    expect(JSON.parse(String(freeBusy?.[1]?.body)).items).toEqual([{ id: calendarId }]);

    await listSlots();
    expect(fetcher).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1);
    await listSlots();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("signs the token request with the service account key", async () => {
    const fetcher = mockGoogle();
    await listSlots();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("https://oauth2.googleapis.com/token");
    const form = init?.body as URLSearchParams;
    expect(form.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    expect(form.get("assertion")).toBe(createServiceAccountJwt(account, Date.now()));
  });

  it.each([
    ["a network failure", () => vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))],
    ["a Google error status", () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 500 }))],
    ["a calendar error", () => vi.spyOn(globalThis, "fetch").mockImplementation(async input =>
      String(input).includes("oauth2")
        ? Response.json({ access_token: "token", expires_in: 3600 })
        : Response.json({ calendars: { [calendarId]: { errors: [{ reason: "notFound" }] } } }))],
  ])("falls back to unverified working-hour slots after %s", async (_name, arrange) => {
    arrange();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const offer = await listSlots();
    expect(offer.verified).toBe(false);
    expect(offer.slots).toHaveLength(8);
    expect(offer.slots[0].start).toBe("2027-01-13T09:00:00.000Z");
  });
});

describe("service account JWT", () => {
  it("has the RS256 header and the calendar.freebusy claims and a verifiable signature", () => {
    const now = Date.parse("2027-01-12T08:00:00Z");
    const [header, claims, signature] = createServiceAccountJwt(account, now).split(".");
    const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    expect(decode(header)).toEqual({ alg: "RS256", typ: "JWT" });
    expect(decode(claims)).toEqual({
      iss: account.client_email,
      scope: "https://www.googleapis.com/auth/calendar.freebusy",
      aud: "https://oauth2.googleapis.com/token",
      iat: now / 1000,
      exp: now / 1000 + 3600,
    });
    const verifier = createVerify("RSA-SHA256").update(`${header}.${claims}`);
    expect(verifier.verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
  });

  it("reads the account from the base64 environment value", () => {
    const encoded = Buffer.from(JSON.stringify({ ...account, extra: "ignored" })).toString("base64");
    expect(parseServiceAccount(encoded)).toEqual(account);
    expect(() => parseServiceAccount(Buffer.from("{}").toString("base64"))).toThrow();
  });
});
