import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const headers = new Headers(request.headers);
  if (path.startsWith("/api/")) {
    const id = crypto.randomUUID();
    headers.set("x-request-id", id);
    const response = NextResponse.next({ request: { headers } });
    response.headers.set("X-Request-Id", id);
    return response;
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");
  headers.set("x-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const needsAdmin = /^\/admin(?:\/|$)/.test(path);
  const needsChat = /^\/chat(?:\/|$)/.test(path);
  const missing = (needsAdmin && !request.cookies.has("bp_admin")) || (needsChat && !request.cookies.has("bp_chat"));
  const response = missing
    ? NextResponse.redirect(new URL(needsAdmin ? "/?login=admin" : "/", request.url))
    : NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
