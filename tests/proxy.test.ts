import { NextRequest } from "next/server";
import { expect, it } from "vitest";
import { proxy } from "@/proxy";

it("forwards a distinct CSP nonce to the renderer and browser for each document", () => {
  const visit = () => proxy(new NextRequest("https://example.test/"));
  const first = visit().headers;
  const policy = first.get("content-security-policy");
  expect(policy).toContain("'strict-dynamic'");
  expect(policy).not.toContain("'unsafe-eval'");
  expect(first.get("x-middleware-request-content-security-policy")).toBe(policy);
  expect(policy).toContain(`'nonce-${first.get("x-middleware-request-x-nonce")}'`);
  expect(visit().headers.get("content-security-policy")).not.toBe(policy);
});

it.each(["chat", "admin"])("redirects missing %s cookies to the home page", path => {
  const response = proxy(new NextRequest(`https://example.test/${path}`));
  expect(response.status).toBe(307);
  expect(new URL(response.headers.get("location")!).pathname).toBe("/");
});

it("adds a request ID for framework-generated API responses", () => {
  const response = proxy(new NextRequest("https://example.test/api/v1/ask"));
  expect(response.headers.get("x-request-id")).toMatch(/^[a-f0-9-]{36}$/);
});
