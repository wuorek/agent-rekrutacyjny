import { expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/admin/login/route";
import { POST as invite } from "@/app/api/admin/invites/route";
import { POST as pause } from "@/app/api/admin/pause/route";
import { POST as revoke } from "@/app/api/admin/revoke/route";
import { POST as logout } from "@/app/api/admin/logout/route";
import { GET as status } from "@/app/api/admin/status/route";
import { POST as redeem } from "@/app/api/auth/invite/route";
import { POST as ask } from "@/app/api/v1/ask/route";
import { setLlmClientForTests } from "@/lib/agent/llm";
import type { AdminOverview } from "@/lib/admin";
import { answer, request, usage } from "./fixtures";

it("issues a scoped invitation, redeems it once, accounts for an answer and revokes access", async () => {
  const session = await login(request("/login", "POST", { password: "test-only-admin" }));
  const admin = { cookie: session.headers.get("set-cookie")!.split(";")[0] };
  const proposal = { label: "Flow", scopes: ["chat", "api"], tokenTtlDays: 2, dailyRequestLimit: 3, budgetUsd: 1 };
  const created = await invite(request("/api/admin/invites", "POST", proposal, admin));
  expect(created.status).toBe(201);

  const { id, password } = await created.json();
  const claim = () => redeem(request("/api/auth/invite", "POST", { id, password }));
  const issued = await claim();
  expect(issued.headers.get("cache-control")).toBe("no-store");
  expect(issued.headers.get("set-cookie")).toMatch(/^bp_chat=.+HttpOnly; SameSite=Strict/);
  const { token, chat } = await issued.json();
  expect(chat).toBe(true);
  expect((await claim()).status).toBe(401);

  const crossProposal = { ...proposal, label: "Cross-site" };
  const foreign = await (await invite(request("/api/admin/invites", "POST", crossProposal, admin))).json();
  const crossSite = await redeem(request("/api/auth/invite", "POST", { id: foreign.id, password: foreign.password }, {
    origin: "https://attacker.test",
  }));
  expect(crossSite.headers.get("set-cookie")).toBeNull();
  expect((await crossSite.json()).chat).toBe(false);

  const askQuestion = () => ask(request("/api/v1/ask", "POST", { question: "Skills?", lang: "en" }, {
    authorization: `Bearer ${token}`,
  }));
  setLlmClientForTests({ answer: async () => ({ result: answer, usage }) });
  await pause(request("/api/admin/pause", "POST", { paused: true }, admin));
  expect((await (await askQuestion()).json()).error.code).toBe("LLM_PAUSED");
  await pause(request("/api/admin/pause", "POST", { paused: false }, admin));
  expect(await (await askQuestion()).json()).toEqual(answer);

  const dashboard = await status(request("/api/admin/status", "GET", undefined, admin));
  const overview: AdminOverview = await dashboard.json();
  expect(overview.costUsd).toBeGreaterThan(0);
  const flow = overview.tokens.find(item => item.label === "Flow")!;
  expect(flow).toMatchObject({ label: "Flow", daily_request_limit: 3, requests: 1 });
  expect(overview.messages).toHaveLength(1);
  expect(JSON.stringify(overview)).not.toContain(token);
  expect(JSON.stringify(overview)).not.toContain(password);

  await revoke(request("/api/admin/revoke", "POST", { id: flow.id }, admin));
  expect((await askQuestion()).status).toBe(401);
  const closed = await logout(request("/api/admin/logout", "POST", {}, admin));
  expect(closed.headers.get("set-cookie")).toContain("Max-Age=0");
});
