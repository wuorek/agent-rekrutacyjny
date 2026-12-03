import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { verifyChatSession } from "@/lib/auth";
import { getFacts } from "@/lib/facts";
import { remainingRequests } from "@/lib/limits";
import { ChatView } from "./chat-view";

export default async function Chat() {
  const token = verifyChatSession((await cookies()).get("bp_chat")?.value);
  if (!token) {
    redirect("/");
  }
  const sources = getFacts().map(({ id, pl, en }) => ({ id, pl, en }));
  return <ChatView initialRemaining={remainingRequests(token)} sources={sources} />;
}
