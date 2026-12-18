import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";

export const metadata: Metadata = { title: "Vision Clone", description: "AI PM dashboard for Shopify theme work" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">
        <header className="flex items-center gap-6 border-b border-line bg-card px-6 py-3">
          <Link href="/" className="flex items-center gap-2 text-xl font-bold">
            <span className="grid size-6 place-items-center rounded-full border-[3px] border-ink"><span className="size-2 rounded-full bg-ink" /></span>
            Vision
          </Link>
          <nav className="flex gap-5 text-sm text-mute">
            <Link href="/" className="font-semibold text-ink">Teams</Link>
            <Link href="/settings" className="hover:text-ink">Settings</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-[1500px] px-6 pb-16 pt-5">{children}</main>
      </body>
    </html>
  );
}
