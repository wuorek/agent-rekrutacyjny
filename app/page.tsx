import { AccessForm } from "./ui/access-form";

export default async function Home({ searchParams }: {
  searchParams: Promise<{ login?: string }>;
}) {
  return <AccessForm admin={(await searchParams).login === "admin"} />;
}
