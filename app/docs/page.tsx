import { config } from "@/lib/config";
import { DocsView } from "./docs-view";

export default function Docs() {
  return <DocsView baseUrl={new URL(config().PUBLIC_BASE_URL).origin} />;
}
