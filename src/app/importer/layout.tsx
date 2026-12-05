import { guardPage } from "@/lib/pageGuard";

export const dynamic = "force-dynamic";

// Only importer accounts see these pages; the API checks the same on every call.
export default async function ImporterLayout({ children }: { children: React.ReactNode }) {
  await guardPage("importer");
  return children;
}
