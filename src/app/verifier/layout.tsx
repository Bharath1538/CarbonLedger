import { guardPage } from "@/lib/pageGuard";

export const dynamic = "force-dynamic";

// Only verifier accounts see these pages; the API checks the same on every call.
export default async function VerifierLayout({ children }: { children: React.ReactNode }) {
  await guardPage("verifier");
  return children;
}
