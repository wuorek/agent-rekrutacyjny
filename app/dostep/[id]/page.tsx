import { config } from "@/lib/config";
import { RedeemForm } from "./redeem-form";

export default async function Invitation({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <RedeemForm id={id} baseUrl={new URL(config().PUBLIC_BASE_URL).origin} />;
}
