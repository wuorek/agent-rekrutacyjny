import { describe, expect, it, vi } from "vitest";
import { requireAdmin } from "@/lib/admin";
import { resetConfigForTests } from "@/lib/config";
import { sessionCookie } from "@/lib/cookies";
import { db } from "@/lib/db";
import { request } from "@/tests/fixtures";
import {
  createInvite, createToken, redeemInvite, revokeToken, signSession, tokenHash,
  verifyAdminSession, verifyChatSession, verifyToken,
} from "./index";

const input = { label: "Fixture", scopes: ["chat" as const], tokenTtlDays: 2 };

describe("token credentials", () => {
  it("stores only the digest and enforces the scope", () => {
    const { id, token } = createToken(input);
    expect(token).toMatch(/^bp_[A-Za-z0-9_-]{43}$/);
    const row = db().prepare("SELECT * FROM tokens WHERE id=?").get(id);
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row?.hash).toBe(tokenHash(token));
    expect(verifyToken(token, "chat")?.id).toBe(id);
    expect(verifyToken(token, "api")).toBeNull();
    expect(verifyToken(tokenHash(token), "chat")).toBeNull();
  });

  it("rejects expired and revoked tokens", () => {
    const expired = createToken({ ...input, expiresAt: Date.now() - 1 });
    expect(verifyToken(expired.token, "chat")).toBeNull();
    const active = createToken(input);
    revokeToken(active.id);
    expect(verifyToken(active.token, "chat")).toBeNull();
  });
});

describe("purpose-bound sessions", () => {
  it("isolates admin and chat and checks the underlying token on each use", () => {
    const { id } = createToken(input);
    const expires = Date.now() + 60_000;
    const chat = signSession(`chat:${id}`, expires);
    const admin = signSession("admin", expires);
    expect(verifyAdminSession(admin)).toBe(true);
    expect(verifyChatSession(admin)).toBeNull();
    expect(verifyAdminSession(chat)).toBe(false);
    expect(verifyChatSession(chat)?.id).toBe(id);
    expect(verifyAdminSession(admin + ".suffix")).toBe(false);
    expect(verifyAdminSession(signSession("admin", Date.now() - 1))).toBe(false);
    revokeToken(id);
    expect(verifyChatSession(chat)).toBeNull();
    const api = createToken({ ...input, scopes: ["api"] });
    expect(verifyChatSession(signSession(`chat:${api.id}`, expires))).toBeNull();
  });

  it("protects the admin namespace and validates mutation origins", () => {
    expect(() => requireAdmin(request("/api/admin/status"))).toThrowError(expect.objectContaining({ status: 401 }));
    const cookie = `bp_admin=${signSession("admin", Date.now() + 60_000)}`;
    const wrongOrigin = request("/api/admin/pause", "POST", {}, { cookie, origin: "https://other.test" });
    expect(() => requireAdmin(wrongOrigin)).toThrowError(expect.objectContaining({ status: 403 }));
    expect(() => requireAdmin(request("/api/admin/pause", "POST", {}, { cookie }))).not.toThrow();
  });

  it("adds Secure on HTTPS and expires cookies at the same path", () => {
    const secure = sessionCookie("bp_chat", "", 0);
    for (const flag of ["HttpOnly", "SameSite=Strict", "Secure", "Path=/", "Max-Age=0"]) {
      expect(secure).toContain(flag);
    }
    vi.stubEnv("PUBLIC_BASE_URL", "http://localhost:3000");
    resetConfigForTests();
    expect(sessionCookie("bp_admin", "test", 10)).not.toContain("Secure");
  });
});

describe("invitations", () => {
  it("stores a salted password and creates the token only on redemption", () => {
    const invite = createInvite(input);
    expect(invite.url).toBe(`https://example.test/dostep/${invite.id}`);
    expect(db().prepare("SELECT id FROM tokens").get()).toBeUndefined();
    const row = db().prepare("SELECT password_hash, expires_at FROM invites WHERE id=?").get(invite.id);
    expect(row?.password_hash).not.toContain(invite.password);
    expect(Number(row?.expires_at)).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    const { token } = redeemInvite(invite.id, invite.password, "ip1");
    expect(verifyToken(token, "chat")?.label).toBe(input.label);
    expect(() => redeemInvite(invite.id, invite.password, "ip2")).toThrow();
    expect(db().prepare("SELECT count(*) AS n FROM tokens").get()?.n).toBe(1);
  });

  it("rejects the admin password and an expired link", () => {
    const invite = createInvite(input);
    expect(() => redeemInvite(invite.id, "test-only-admin", "ip")).toThrow();
    db().prepare("UPDATE invites SET expires_at=? WHERE id=?").run(Date.now(), invite.id);
    expect(() => redeemInvite(invite.id, invite.password, "ip")).toThrow();
  });

  it("locks a link after five failures and enforces a separate IP limit", () => {
    const invite = createInvite(input);
    for (let i = 0; i < 5; i++) {
      expect(() => redeemInvite(invite.id, "wrong", "ip1")).toThrow();
    }
    expect(() => redeemInvite(invite.id, invite.password, "ip2")).toThrow();
    const fresh = createInvite(input);
    expect(() => redeemInvite(fresh.id, fresh.password, "ip1")).toThrowError(expect.objectContaining({ status: 429 }));
    expect(redeemInvite(fresh.id, fresh.password, "ip3").token).toMatch(/^bp_/);
  });
});
