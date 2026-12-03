import { config } from "./config";

type CookieName = "bp_admin" | "bp_chat";

export function readCookie(request: Request, name: CookieName) {
  const parts = request.headers.get("cookie")?.split(";").map(part => part.trim());
  return parts?.find(part => part.startsWith(`${name}=`))?.slice(name.length + 1);
}

export function sessionCookie(name: CookieName, value: string, maxAge: number) {
  const attributes = ["Path=/", "HttpOnly", "SameSite=Strict", `Max-Age=${Math.max(0, Math.floor(maxAge))}`];
  if (new URL(config().PUBLIC_BASE_URL).protocol === "https:") {
    attributes.push("Secure");
  }
  return [`${name}=${value}`, ...attributes].join("; ");
}
