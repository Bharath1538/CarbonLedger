import { guardPage } from "@/lib/pageGuard";

export const dynamic = "force-dynamic";

// Only mill accounts see these pages; the API checks the same on every call.
export default async function MillLayout({ children }: { children: React.ReactNode }) {
  await guardPage("mill");
  return children;
}
