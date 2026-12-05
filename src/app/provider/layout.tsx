import { guardPage } from "@/lib/pageGuard";

export const dynamic = "force-dynamic";

// Only admin accounts see these pages; the API checks the same on every call.
export default async function ProviderLayout({ children }: { children: React.ReactNode }) {
  await guardPage("admin");
  return children;
}
