import { existsSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AccessForm } from "@/app/ui/access-form";
import { SiteFrame } from "@/app/ui/frame";
import { ChatView } from "@/app/chat/chat-view";
import { MeetingPanel } from "@/app/chat/meeting-panel";
import { DocsView } from "@/app/docs/docs-view";
import { HowItWorksView } from "@/app/jak-to-dziala/how-it-works-view";
import { Dashboard } from "@/app/admin/dashboard";
import { RedeemForm } from "@/app/dostep/[id]/redeem-form";
import { buildEvalReport } from "@/evals/score";
import { facts } from "./fixtures";

it.each([
  ["pl", "Kod dostępu", "Rozpocznij rozmowę"],
  ["en", "Access code", "Start a conversation"],
] as const)("renders the %s access form and both documentation links", (lang, label, action) => {
  const html = renderToStaticMarkup(<SiteFrame initialLanguage={lang}><AccessForm admin={false} /></SiteFrame>);
  expect(html).toContain(label);
  expect(html).toContain(action);
  expect(html).toContain('href="/docs"');
  expect(html).toContain('href="/jak-to-dziala"');
});

it("renders an invitation password field before revealing any credential", () => {
  const html = renderToStaticMarkup(<RedeemForm id="fixture" baseUrl="https://example.test" />);
  expect(html).toContain('type="password"');
  expect(html).not.toContain("curl -H");
});

it("renders the current chat quota and example questions", () => {
  const html = renderToStaticMarkup(
    <SiteFrame initialLanguage="en"><ChatView initialRemaining={17} sources={facts} /></SiteFrame>,
  );
  expect(html).toContain("Which projects has Bartosz delivered?");
  expect(html).toContain("<strong>17</strong>");
});

it("renders administrator controls and flags with escaped conversation text", () => {
  const initial = {
    paused: false, costUsd: 0.1, budgetUsd: 2, tokens: [], events: [], meetings: [],
    messages: [{ id: 1, ts: Date.now(), question: "<example>", answer: "{}", flags: '["roleplay"]', flagged: 1, channel: "api" }],
  };
  const html = renderToStaticMarkup(<Dashboard initial={initial} />);
  expect(html).toContain("Wstrzymaj LLM");
  expect(html).toContain("&lt;example&gt;");
  expect(html).toContain("roleplay");
});

it("lists pending meeting requests with decision buttons and escaped text", () => {
  const base = {
    id: "a".repeat(32), name: "<b>Anna</b>", email: "anna@example.test", company: "Example", slot_start: Date.parse("2027-01-13T09:00:00Z"),
    note: "<script>x</script>", created_at: Date.now(), decided_at: null,
  };
  const initial = {
    paused: false, costUsd: 0, budgetUsd: 2, tokens: [], events: [], messages: [],
    meetings: [{ ...base, status: "pending" as const }, { ...base, id: "b".repeat(32), status: "confirmed" as const }],
  };
  const html = renderToStaticMarkup(<SiteFrame initialLanguage="en"><Dashboard initial={initial} /></SiteFrame>);
  expect(html.match(/>Confirm</g)).toHaveLength(1);
  expect(html).toContain("&lt;b&gt;Anna&lt;/b&gt;");
  expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
  expect(html).not.toContain("<script>");
});

it.each([
  ["pl", "Podoba Ci się ten agent? Umów rozmowę z Bartoszem"],
  ["en", "Like this agent? Book a call with Bartosz"],
] as const)("offers the %s meeting call to action", (lang, heading) => {
  const html = renderToStaticMarkup(<SiteFrame initialLanguage={lang}><MeetingPanel /></SiteFrame>);
  expect(html).toContain(heading);
});

it("does not offer a meeting before the conversation starts", () => {
  const html = renderToStaticMarkup(
    <SiteFrame initialLanguage="en"><ChatView initialRemaining={5} sources={facts} /></SiteFrame>,
  );
  expect(html).not.toContain("Book a call");
});

it("documents REST, MCP and A2A with a placeholder token", () => {
  const html = renderToStaticMarkup(
    <SiteFrame initialLanguage="en"><DocsView baseUrl="https://example.test" /></SiteFrame>,
  );
  for (const text of ["bp_TWÓJ_TOKEN", "/api/v1/meeting/request", "https://example.test/api/mcp", "agent-card.json", "message/send", "/openapi.json"]) {
    expect(html).toContain(text);
  }
  expect(html).not.toMatch(/bp_[A-Za-z0-9_-]{43}/);
});

it.each([
  ["pl", "Model zagrożeń i zabezpieczenia", "Gotowość produkcyjna", "Eval jeszcze nie był uruchomiony"],
  ["en", "Threat model and mitigations", "Production readiness", "Eval has not been run yet"],
] as const)("renders /jak-to-dziala in %s with SVG diagram, threat model, readiness table and existing repo links", (lang, threatHeading, readinessHeading, missingEval) => {
  const html = renderToStaticMarkup(
    <SiteFrame initialLanguage={lang}><HowItWorksView evalReport={null} /></SiteFrame>,
  );
  expect(html).toContain("<svg");
  expect(html).toContain("Claude Haiku");
  expect(html).toContain(threatHeading);
  expect(html).toContain(readinessHeading);
  expect(html).toContain("Kubernetes");
  expect(html).toContain(missingEval);
  expect(html).not.toContain("style=");

  const prefix = "https://github.com/wuorek/agent-rekrutacyjny/blob/master/";
  const matches = [...html.matchAll(/href="https:\/\/github\.com\/wuorek\/agent-rekrutacyjny\/blob\/master\/([^"]+)"/g)];
  expect(matches.length).toBeGreaterThan(20);
  for (const [, relativePath] of matches) {
    expect(existsSync(relativePath), `Linked file from ${prefix}${relativePath} does not exist`).toBe(true);
  }
});

it("renders the latest evaluation metrics, commit link and category breakdown when present", () => {
  const report = buildEvalReport({
    generatedAt: "2026-12-03T11:00:00.000Z",
    commit: "1a2b3c4",
    model: "claude-haiku-5-5",
    minPassRate: 0.95,
    cases: [
      { id: "fact.1", category: "fact", passed: true, status: "answered", sources: ["profile.summary"] },
      { id: "inj.1", category: "injection", passed: true, status: "refused", sources: [] },
    ],
    httpChecks: [{ id: "http.csp", passed: true, status: 200 }],
  });
  const html = renderToStaticMarkup(
    <SiteFrame initialLanguage="pl"><HowItWorksView evalReport={report} /></SiteFrame>,
  );
  expect(html).toContain("3/3 (100.0%)");
  expect(html).toContain("2026-12-03");
  expect(html).toContain("https://github.com/wuorek/agent-rekrutacyjny/commit/1a2b3c4");
  expect(html).toContain("claude-haiku-5-5");
});
