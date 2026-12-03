/// <reference types="vite/client" />
import { describe, expect, it, vi } from "vitest";
import { POST as ask } from "@/app/api/v1/ask/route";
import { GET as profile } from "@/app/api/v1/profile/route";
import { GET as usageReport } from "@/app/api/v1/usage/route";
import { POST as login } from "@/app/api/auth/admin/login/route";
import { POST as access } from "@/app/api/auth/access/route";
import { POST as chat } from "@/app/api/chat/ask/route";
import { GET as health } from "@/app/api/health/route";
import { GET as ready } from "@/app/api/ready/route";
import { setLlmPaused } from "@/lib/admin";
import { setLlmClientForTests } from "@/lib/agent/llm";
import { createToken, revokeToken, signSession } from "@/lib/auth";
import { resetConfigForTests } from "@/lib/config";
import { db } from "@/lib/db";
import { answer, facts, request, usage } from "./fixtures";

type Handler = (request: Request) => Promise<Response>;
type Route = Partial<Record<"GET" | "POST", Handler>>;

const adminRoutes = import.meta.glob<Route>("../app/api/admin/**/route.ts", { eager: true });

describe("admin routes", () => {
  for (const [path, methods] of Object.entries(adminRoutes)) {
    for (const [method, handler] of Object.entries(methods)) {
      it(`requires an admin session for ${method} ${path}`, async () => {
        const response = await handler(request("/admin", method));
        expect(response.status).toBe(401);
        expect(response.headers.get("x-request-id")).toBeTruthy();
        expect((await response.json()).error.code).toBe("UNAUTHORIZED");
        if (method === "POST") {
          const cookie = `bp_admin=${signSession("admin", Date.now() + 60_000)}`;
          expect((await handler(request("/admin", method, {}, { cookie, origin: "https://other.test" }))).status).toBe(403);
        }
      });
    }
  }

  it("logs in with the correct password and limits five failed attempts per IP for 15 minutes", async () => {
    vi.useFakeTimers();
    const attempt = (password: string) => login(request("/login", "POST", { password }));
    expect((await attempt("test-only-admin")).headers.get("set-cookie")).toContain("bp_admin=");
    expect((await login(request("/login", "POST", { password: "test-only-admin" }, { origin: "" }))).status).toBe(403);
    for (let i = 0; i < 5; i++) {
      expect((await attempt("wrong")).status).toBe(401);
    }
    expect((await attempt("test-only-admin")).status).toBe(429);
    vi.advanceTimersByTime(15 * 60_000);
    expect((await attempt("test-only-admin")).status).toBe(200);
  });
});

describe("chat access", () => {
  it("limits attempts and records failed authentication with a hashed IP", async () => {
    const attempt = () => access(request("/api/auth/access", "POST", { token: "invalid" }, { "x-forwarded-for": "192.0.2.1" }));
    for (let i = 0; i < 10; i++) {
      expect((await attempt()).status).toBe(401);
    }
    expect((await attempt()).status).toBe(429);
    const events = db().prepare("SELECT type, ip_hash FROM security_events").all();
    expect(events).toHaveLength(11);
    expect(events[0].ip_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(events.at(-1)?.type).toBe("RATE_LIMITED");
  });

  it("rejects a revoked chat session on its next request", async () => {
    const { id, token } = createToken({ label: "chat", scopes: ["chat"] });
    const login = await access(request("/api/auth/access", "POST", { token }));
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    setLlmClientForTests({ answer: async () => ({ result: answer, usage }) });
    const send = () => chat(request("/api/chat/ask", "POST", { question: "Skills?" }, { cookie }));
    expect((await (await send()).json()).remaining).toBe(99);
    revokeToken(id);
    expect((await send()).status).toBe(401);
  });
});

describe("REST API", () => {
  it("requires Bearer and API scope before parsing the request", async () => {
    const chat = createToken({ label: "chat", scopes: ["chat"] });
    for (const authorization of ["", `Bearer ${chat.token}`]) {
      const response = await ask(request("/api/v1/ask", "POST", {}, { authorization }));
      expect(response.status).toBe(401);
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      expect((await response.json()).error.code).toBe("UNAUTHORIZED");
    }
    expect((await profile(request("/api/v1/profile"))).status).toBe(401);
    expect((await usageReport(request("/api/v1/usage"))).status).toBe(401);
  });

  it("returns localized facts and daily usage without invoking the model", async () => {
    const { token } = createToken({ label: "api", scopes: ["api"], dailyRequestLimit: 17 });
    const headers = { authorization: `Bearer ${token}` };
    const response = await profile(request("/api/v1/profile?lang=en", "GET", undefined, headers));
    expect((await response.json()).facts[0].text).toBe(facts[0].en);
    expect((await profile(request("/api/v1/profile?lang=es", "GET", undefined, headers))).status).toBe(400);
    const count = await usageReport(request("/api/v1/usage", "GET", undefined, headers));
    expect(await count.json()).toEqual({ limit: 17, remaining: 17 });
  });

  it("bounds the JSON body before parsing, including requests without Content-Length", async () => {
    const { token } = createToken({ label: "api", scopes: ["api"] });
    const headers = { authorization: `Bearer ${token}` };
    const response = await ask(request("/api/v1/ask", "POST", { padding: "x".repeat(65_536) }, headers));
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INPUT_TOO_LONG");
  });

  it("maps invalid input, upstream failures and pauses, and logs no question or credential", async () => {
    const { token } = createToken({ label: "api", scopes: ["api"] });
    const headers = { authorization: `Bearer ${token}` };
    const send = (question: string) => ask(request("/api/v1/ask", "POST", { question }, headers));
    const malformed = new Request("https://example.test/api/v1/ask", { method: "POST", headers, body: "{" });
    expect((await (await ask(malformed)).json()).error.code).toBe("INVALID_REQUEST");
    expect((await (await send("x".repeat(1501))).json()).error.code).toBe("INPUT_TOO_LONG");
    const logger = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await send("private question fixture");
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: { code: "UPSTREAM_ERROR", message: "The model service could not complete the request." } });
    const log = logger.mock.calls[0][0];
    expect(log).not.toContain("private question fixture");
    expect(log).not.toContain(token);
    expect(JSON.parse(log)).toMatchObject({ requestId: response.headers.get("x-request-id"), status: 502, channel: "api.ask" });
    setLlmPaused(true);
    expect((await send("test")).status).toBe(503);
  });
});

it("reports liveness and readiness without diagnostics", async () => {
  expect(await (await health(request("/api/health"))).json()).toEqual({ status: "ok" });
  expect(await (await ready(request("/api/ready"))).json()).toEqual({ status: "ready" });
  vi.stubEnv("MODEL_INPUT_USD_PER_MILLION", "");
  resetConfigForTests();
  const response = await ready(request("/api/ready"));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ status: "unavailable" });
});
