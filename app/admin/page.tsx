import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { adminOverview, requireAdmin } from "@/lib/admin";
import { config } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { Dashboard } from "./dashboard";

export default async function Admin() {
  const request = new Request(config().PUBLIC_BASE_URL, { headers: await headers() });
  try {
    requireAdmin(request);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      redirect("/?login=admin");
    }
    throw error;
  }
  return <Dashboard initial={adminOverview()} />;
}
