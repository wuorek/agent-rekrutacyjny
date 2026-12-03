import { connection } from "next/server";
import { readLatestEval } from "@/lib/eval-report";
import { HowItWorksView } from "./how-it-works-view";

export default async function HowItWorks() {
  await connection();
  return <HowItWorksView evalReport={readLatestEval()} />;
}
