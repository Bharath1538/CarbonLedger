import type { Metadata } from "next";
import "./globals.css";
import Shell, { type ShellUser } from "@/components/Shell";
import { THEME_SCRIPT } from "@/components/ThemeToggle";
import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";

export const metadata: Metadata = {
  title: "CarbonLedger",
  description: "Verifier-ready CBAM emissions data. EU importers pay per verified tonne.",
};

// Fonts load from Google Fonts at runtime (no build-time download), with system fallbacks.
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const u = await currentUser();
  const org = u?.mill_id ? (db().prepare("SELECT name FROM mills WHERE id = ?").get(u.mill_id) as { name: string } | undefined)?.name
    : u?.importer_id ? (db().prepare("SELECT name FROM importers WHERE id = ?").get(u.importer_id) as { name: string } | undefined)?.name : undefined;
  const user: ShellUser | null = u ? { name: u.name, email: u.email, role: u.role, org: org ?? null } : null;
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"
        />
      </head>
      <body className="font-sans antialiased">
        <Shell user={user}>{children}</Shell>
      </body>
    </html>
  );
}
